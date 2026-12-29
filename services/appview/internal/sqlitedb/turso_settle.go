package sqlitedb

import (
	"context"
	"time"
)

const (
	// A canceled BEGIN may already have been granted the write lock. Waiting one
	// more round trip lets it be rolled back; a BEGIN still queued behind another
	// writer holds nothing and is safe to abandon.
	beginSettleGrace = time.Second
	// A statement inside a write transaction runs while the lock is held.
	statementSettleGrace = 5 * time.Second
)

// settle returns a context that outlives ctx by at most grace. Canceling an
// in-flight request loses the driver's session token, so ROLLBACK can no longer
// be sent and Turso keeps the global write lock until the session expires.
func settle(ctx context.Context, grace time.Duration) (context.Context, context.CancelFunc) {
	settled, cancel := context.WithCancel(context.WithoutCancel(ctx))
	stop := context.AfterFunc(ctx, func() {
		timer := time.NewTimer(grace)
		defer timer.Stop()
		select {
		case <-timer.C:
			cancel()
		case <-settled.Done():
		}
	})
	return settled, func() { stop(); cancel() }
}
