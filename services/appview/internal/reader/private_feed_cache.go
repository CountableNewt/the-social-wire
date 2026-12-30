package reader

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/ingest"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

const (
	privateFeedTTL        = time.Minute
	privateFeedFailureTTL = 15 * time.Second
	privateFeedCacheBytes = 32 << 20
)

type privateFeedFetch func(context.Context, string) ([]thinstore.IndexedContentItem, error)

// The viewer is part of the key so one person's requests never reuse, or reveal
// through timing, a feed fetched for someone else.
type privateFeedKey struct{ viewer, feed string }

type privateFeedEntry struct {
	items   []thinstore.IndexedContentItem
	err     error
	expires time.Time
	bytes   int
}

type privateFeedFlight struct {
	done    chan struct{}
	cancel  context.CancelFunc
	waiters int
	items   []thinstore.IndexedContentItem
	err     error
}

// privateFeedCache briefly reuses private RSS responses in process memory so
// paging, counts and bulk selection do not each download the same feeds. Nothing
// here is persisted or logged. Callers must not modify the returned items.
type privateFeedCache struct {
	mu      sync.Mutex
	entries map[privateFeedKey]*privateFeedEntry
	flights map[privateFeedKey]*privateFeedFlight
	bytes   int
}

func newPrivateFeedCache() *privateFeedCache {
	return &privateFeedCache{entries: map[privateFeedKey]*privateFeedEntry{}, flights: map[privateFeedKey]*privateFeedFlight{}}
}

func (c *privateFeedCache) read(ctx context.Context, viewer, feed string, fetch privateFeedFetch) ([]thinstore.IndexedContentItem, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	key := privateFeedKey{viewer, feed}
	c.mu.Lock()
	if entry := c.entries[key]; entry != nil {
		if time.Now().Before(entry.expires) {
			c.mu.Unlock()
			return entry.items, entry.err
		}
		c.drop(key, entry)
	}
	flight := c.flights[key]
	if flight == nil {
		// One caller leaving must not fail the others. The fetch stops when the
		// last caller leaves, so it never outlives request scope.
		fetchCtx, cancel := context.WithCancel(context.WithoutCancel(ctx))
		flight = &privateFeedFlight{done: make(chan struct{}), cancel: cancel}
		c.flights[key] = flight
		go c.run(fetchCtx, key, flight, fetch)
	}
	flight.waiters++
	c.mu.Unlock()

	select {
	case <-flight.done:
		return flight.items, flight.err
	case <-ctx.Done():
		c.mu.Lock()
		defer c.mu.Unlock()
		if flight.waiters--; flight.waiters == 0 {
			flight.cancel()
			if c.flights[key] == flight {
				delete(c.flights, key)
			}
		}
		return nil, ctx.Err()
	}
}

func (c *privateFeedCache) run(ctx context.Context, key privateFeedKey, flight *privateFeedFlight, fetch privateFeedFetch) {
	defer flight.cancel()
	// Freshness is measured from the request to the publisher.
	started := time.Now()
	flight.items, flight.err = fetch(ctx, key.feed)
	c.mu.Lock()
	defer c.mu.Unlock()
	defer close(flight.done)
	if c.flights[key] != flight {
		return // Every caller left.
	}
	delete(c.flights, key)
	entry := &privateFeedEntry{items: flight.items, err: flight.err, expires: started.Add(privateFeedLifetime(flight.err)), bytes: privateFeedSize(flight.items)}
	remaining := time.Until(entry.expires)
	if remaining <= 0 || c.bytes+entry.bytes > privateFeedCacheBytes {
		return
	}
	c.entries[key] = entry
	c.bytes += entry.bytes
	time.AfterFunc(remaining, func() {
		c.mu.Lock()
		defer c.mu.Unlock()
		c.drop(key, entry)
	})
}

func (c *privateFeedCache) drop(key privateFeedKey, entry *privateFeedEntry) {
	if c.entries[key] == entry {
		delete(c.entries, key)
		c.bytes -= entry.bytes
	}
}

func privateFeedLifetime(err error) time.Duration {
	if err == nil {
		return privateFeedTTL
	}
	var rate *ingest.PrivateRSSRateLimit
	if errors.As(err, &rate) {
		return min(time.Duration(rate.Seconds)*time.Second, privateFeedTTL)
	}
	return privateFeedFailureTTL
}

func privateFeedSize(items []thinstore.IndexedContentItem) int {
	size := 0
	for _, item := range items {
		size += 512 + len(item.URI) + len(item.Render.Title)
		for _, text := range []*string{item.Render.ContentHTML, item.Render.Summary, item.Render.ThumbnailURL, item.Render.ArticleURL} {
			if text != nil {
				size += len(*text)
			}
		}
	}
	return size
}
