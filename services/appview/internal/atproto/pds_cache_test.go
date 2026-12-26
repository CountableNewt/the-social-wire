package atproto

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestResolvePDSBaseStrictFreshHonorsCooldownAndUpdatesCache(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	cache := NewPDSResolutionCache()
	cache.now = func() time.Time { return now }

	currentPDS := "https://old-pds.socialwire.dev"
	plcCalls := 0
	resolver := NewResolver(testDoerFunc(func(r *http.Request) (*http.Response, error) {
		plcCalls++
		return &http.Response{
			StatusCode: http.StatusOK,
			Body: io.NopCloser(strings.NewReader(
				`{"service":[{"id":"#atproto_pds","type":"AtprotoPersonalDataServer","serviceEndpoint":"` + currentPDS + `"}]}`,
			)),
		}, nil
	}), "https://plc.directory").WithCache(cache)

	const did = "did:plc:migrated-user"
	got, err := resolver.ResolvePDSBaseStrict(context.Background(), did, EndpointPublicHTTPS)
	if err != nil || got != "https://old-pds.socialwire.dev" || plcCalls != 1 {
		t.Fatalf("initial resolve: got=%q err=%v calls=%d", got, err, plcCalls)
	}

	// Account moves PDS within 10s; cooldown (30s) prevents immediate PLC amplification.
	currentPDS = "https://new-pds.socialwire.dev"
	now = now.Add(10 * time.Second)
	if resolver.CanForceRefreshPDS(did, 30*time.Second) {
		t.Fatal("expected cooldown to block force refresh at 10s")
	}
	got, err = resolver.ResolvePDSBaseStrictFresh(context.Background(), did, EndpointPublicHTTPS, 30*time.Second)
	if err != nil || got != "https://old-pds.socialwire.dev" || plcCalls != 1 {
		t.Fatalf("cooldown resolve: got=%q err=%v calls=%d", got, err, plcCalls)
	}

	// After cooldown elapses (still well inside the 30-minute fresh window),
	// ResolvePDSBaseStrictFresh queries PLC and updates the shared cache.
	now = now.Add(25 * time.Second)
	if !resolver.CanForceRefreshPDS(did, 30*time.Second) {
		t.Fatal("expected force refresh to be allowed after 35s")
	}
	got, err = resolver.ResolvePDSBaseStrictFresh(context.Background(), did, EndpointPublicHTTPS, 30*time.Second)
	if err != nil || got != "https://new-pds.socialwire.dev" || plcCalls != 2 {
		t.Fatalf("refreshed resolve: got=%q err=%v calls=%d", got, err, plcCalls)
	}

	// Subsequent normal ResolvePDSBaseStrict calls see the updated PDS from cache.
	got, err = resolver.ResolvePDSBaseStrict(context.Background(), did, EndpointPublicHTTPS)
	if err != nil || got != "https://new-pds.socialwire.dev" || plcCalls != 2 {
		t.Fatalf("cached updated resolve: got=%q err=%v calls=%d", got, err, plcCalls)
	}
}

type testDoerFunc func(*http.Request) (*http.Response, error)

func (do testDoerFunc) Do(r *http.Request) (*http.Response, error) { return do(r) }
