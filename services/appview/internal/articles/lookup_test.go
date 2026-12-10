package articles

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
)

// Signals once the caller is waiting on the shared lookup result.
type lookupWaitContext struct {
	context.Context
	waiting chan struct{}
	once    sync.Once
}

func (c *lookupWaitContext) Done() <-chan struct{} {
	c.once.Do(func() { close(c.waiting) })
	return c.Context.Done()
}

func TestConcurrentCardAndPreviewShareLookupAcrossCancellation(t *testing.T) {
	const article = "https://publisher.example/story"
	started := make(chan struct{})
	release := make(chan struct{})
	var calls atomic.Int32
	service := &resolver{
		permits: make(chan struct{}, 1),
		page: func(ctx context.Context, url string) ([]byte, string, error) {
			if calls.Add(1) == 1 {
				close(started)
			}
			select {
			case <-release:
				return []byte("<head><title>Story</title></head>"), url, nil
			case <-ctx.Done():
				return nil, "", ctx.Err()
			}
		},
	}
	leader, cancel := context.WithCancel(t.Context())
	defer cancel()
	cardErr := make(chan error, 1)
	go func() {
		_, err := service.resolve(leader, article)
		cardErr <- err
	}()
	<-started
	waiter := &lookupWaitContext{Context: t.Context(), waiting: make(chan struct{})}
	previewErr := make(chan error, 1)
	go func() {
		got, err := service.preview(waiter, article)
		if err == nil && got.Title != "Story" {
			err = errors.New("missing scraped title")
		}
		previewErr <- err
	}()
	<-waiter.waiting
	cancel()
	if err := <-cardErr; !errors.Is(err, context.Canceled) {
		t.Errorf("canceled card returned %v", err)
	}
	close(release)
	if err := <-previewErr; err != nil || calls.Load() != 1 {
		t.Fatalf("surviving preview: calls=%d, err=%v", calls.Load(), err)
	}
	if _, err := service.preview(t.Context(), article); err != nil || calls.Load() != 2 {
		t.Fatalf("completed previews must fetch fresh HTML: calls=%d, err=%v", calls.Load(), err)
	}
}
