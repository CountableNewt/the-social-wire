package reader

import (
	"context"
	"errors"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/ingest"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

const cachedFeed = "https://private.example/feed"

func TestPrivateFeedCacheReusesUntilExpiry(t *testing.T) {
	for name, test := range map[string]struct {
		err error
		ttl time.Duration
	}{
		"success":          {nil, privateFeedTTL},
		"failure":          {errors.New("offline"), privateFeedFailureTTL},
		"short rate limit": {&ingest.PrivateRSSRateLimit{Seconds: 5}, 5 * time.Second},
		"long rate limit":  {&ingest.PrivateRSSRateLimit{Seconds: 3600}, privateFeedTTL},
	} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				cache, calls := newPrivateFeedCache(), 0
				read := func(viewer string) {
					t.Helper()
					items, err := cache.read(t.Context(), viewer, cachedFeed, func(context.Context, string) ([]thinstore.IndexedContentItem, error) {
						calls++
						return []thinstore.IndexedContentItem{{URI: "story"}}, test.err
					})
					if err != test.err || len(items) != 1 {
						t.Fatalf("items=%v err=%v", items, err)
					}
				}
				read("alice")
				time.Sleep(test.ttl - time.Nanosecond)
				read("alice")
				if calls != 1 {
					t.Fatalf("fetched %d times before expiry", calls)
				}
				read("bob")
				if calls != 2 {
					t.Fatal("feed shared between viewers")
				}
				time.Sleep(privateFeedTTL)
				synctest.Wait()
				if len(cache.entries) != 0 || cache.bytes != 0 {
					t.Fatalf("retained %d entries, %d bytes", len(cache.entries), cache.bytes)
				}
				read("alice")
				if calls != 3 {
					t.Fatal("expired feed reused")
				}
			})
		})
	}
}

func TestPrivateFeedCacheSharesFetchAndSurvivesOneCancellation(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		cache, release := newPrivateFeedCache(), make(chan struct{})
		var calls atomic.Int32
		fetch := func(ctx context.Context, _ string) ([]thinstore.IndexedContentItem, error) {
			calls.Add(1)
			select {
			case <-release:
				return []thinstore.IndexedContentItem{{URI: "story"}}, nil
			case <-ctx.Done():
				return nil, ctx.Err()
			}
		}
		first, cancel := context.WithCancel(t.Context())
		var group sync.WaitGroup
		group.Go(func() {
			if _, err := cache.read(first, "alice", cachedFeed, fetch); !errors.Is(err, context.Canceled) {
				t.Errorf("cancelled caller got %v", err)
			}
		})
		synctest.Wait()
		group.Go(func() {
			if items, err := cache.read(t.Context(), "alice", cachedFeed, fetch); err != nil || len(items) != 1 {
				t.Errorf("remaining caller got %v %v", items, err)
			}
		})
		synctest.Wait()
		cancel()
		synctest.Wait()
		close(release)
		group.Wait()
		if calls.Load() != 1 {
			t.Fatalf("fetched %d times", calls.Load())
		}
	})
}

func TestPrivateFeedCacheStopsAndForgetsAbandonedFetch(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		cache := newPrivateFeedCache()
		ctx, cancel := context.WithTimeout(t.Context(), time.Second)
		defer cancel()
		stopped := false
		_, err := cache.read(ctx, "alice", cachedFeed, func(ctx context.Context, _ string) ([]thinstore.IndexedContentItem, error) {
			<-ctx.Done()
			stopped = true
			return nil, ctx.Err()
		})
		synctest.Wait()
		if !errors.Is(err, context.DeadlineExceeded) || !stopped || len(cache.entries) != 0 || len(cache.flights) != 0 {
			t.Fatalf("err=%v stopped=%t entries=%d flights=%d", err, stopped, len(cache.entries), len(cache.flights))
		}
	})
}

func TestPrivateFeedCacheBoundsMemory(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		cache := newPrivateFeedCache()
		body := strings.Repeat("x", privateFeedCacheBytes)
		_, err := cache.read(t.Context(), "alice", cachedFeed, func(context.Context, string) ([]thinstore.IndexedContentItem, error) {
			return []thinstore.IndexedContentItem{{Render: thinstore.ContentRenderFields{ContentHTML: &body}}}, nil
		})
		if err != nil || len(cache.entries) != 0 || cache.bytes != 0 {
			t.Fatalf("err=%v entries=%d bytes=%d", err, len(cache.entries), cache.bytes)
		}
	})
}
