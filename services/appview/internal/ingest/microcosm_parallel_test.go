package ingest

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
)

func TestDiscoveryQueuesLargeSubscriptionRefresh(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		const subscriptions = 256
		gate := make(chan struct{})
		var active, requests atomic.Int32
		service := NewMicrocosm(providerFunc(func(r *http.Request) (*http.Response, error) {
			requests.Add(1)
			if active.Add(1) > 8 {
				t.Error("exceeded discovery capacity")
			}
			defer active.Add(-1)
			select {
			case <-r.Context().Done():
				return nil, r.Context().Err()
			case <-gate:
			}
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"records":[]}`))}, nil
		}), nil, nil)
		var wg sync.WaitGroup
		var failures atomic.Int32
		for i := range subscriptions {
			wg.Go(func() {
				if _, err := service.Check(t.Context(), testDiscoveryScope(fmt.Sprint(i))); err != nil {
					failures.Add(1)
				}
			})
		}
		synctest.Wait()
		if active.Load() != 8 || failures.Load() != 0 {
			t.Errorf("active=%d premature failures=%d", active.Load(), failures.Load())
		}
		ctx, cancel := context.WithCancel(t.Context())
		result := make(chan error, 1)
		go func() { _, err := service.Check(ctx, testDiscoveryScope("cancel")); result <- err }()
		synctest.Wait()
		cancel()
		if err := <-result; !errors.Is(err, context.Canceled) {
			t.Errorf("queued cancellation: %v", err)
		}
		synctest.Wait()
		close(gate)
		wg.Wait()
		if failures.Load() != 0 || int(requests.Load()) != subscriptions*len(documentCollections) {
			t.Fatalf("failed=%d provider calls=%d", failures.Load(), requests.Load())
		}
	})
}

type discoveryLookupProbe struct {
	PublicDiscoveryStore
	calls  atomic.Int32
	active atomic.Int32
	gate   chan struct{}
}

func (s *discoveryLookupProbe) KnownContentItems(ctx context.Context, uris []string) (map[string]bool, error) {
	s.calls.Add(1)
	s.active.Add(1)
	defer s.active.Add(-1)
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-s.gate:
	}
	if len(uris) != 25 {
		return nil, fmt.Errorf("expected a full page, got %d", len(uris))
	}
	known := make(map[string]bool, len(uris))
	for _, uri := range uris {
		known[uri] = true
	}
	return known, nil
}

func TestDiscoveryBatchesCachedRecordsAndLimitsStoreConcurrency(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		store := &discoveryLookupProbe{gate: make(chan struct{})}
		scope := testDiscoveryScope("cached")
		records := make([]backlink, 25)
		for i := range records {
			records[i] = backlink{DID: scope.Author, Collection: documentCollections[0], RKey: fmt.Sprint(i)}
		}
		body, err := json.Marshal(map[string]any{"records": records})
		if err != nil {
			t.Fatal(err)
		}
		service := NewMicrocosm(providerFunc(func(r *http.Request) (*http.Response, error) {
			if r.URL.Hostname() != "constellation.microcosm.blue" {
				return nil, errors.New("unexpected hydration")
			}
			data := `{"records":[]}`
			if r.URL.Query().Get("source") == documentCollections[0]+":site" {
				data = string(body)
			}
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(data))}, nil
		}), store, nil)
		var wg sync.WaitGroup
		for i := range 16 {
			wg.Go(func() {
				// Each pair of callers shares a single flight.
				count, err := service.Check(t.Context(), testDiscoveryScope(fmt.Sprint(i/2)))
				if err != nil || count != 0 {
					t.Errorf("cached check: %d, %v", count, err)
				}
			})
		}
		synctest.Wait()
		if store.active.Load() != 4 {
			t.Errorf("concurrent store calls: %d", store.active.Load())
		}
		close(store.gate)
		wg.Wait()
		if store.calls.Load() != 8 {
			t.Errorf("wanted one lookup per distinct page, got %d", store.calls.Load())
		}
	})
}
