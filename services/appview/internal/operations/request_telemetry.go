package operations

import (
	"context"
	"errors"
	"net/http"
	"sync/atomic"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
)

type requestTelemetryKey struct{}

func telemetryFor(ctx context.Context, fallback *TelemetryBuffer) *TelemetryBuffer {
	if buffer, ok := ctx.Value(requestTelemetryKey{}).(*TelemetryBuffer); ok {
		return buffer
	}
	return fallback
}

// telemetryPause is how long an instance stops exporting after a timed-out
// flush. A timeout means the store's single write lock is contended; retrying on
// every request would keep it contended and delay the product writes behind it.
const telemetryPause = 30 * time.Second

// RequestTelemetry owns and flushes signals before the handler invocation ends.
// No exporter goroutine or cross-request retry queue is required in Functions.
func RequestTelemetry(template *TelemetryBuffer) httpx.Middleware {
	var pausedUntil atomic.Int64
	return func(next httpx.Handler) httpx.Handler {
		return func(w http.ResponseWriter, r *http.Request) error {
			if template == nil {
				return next(w, r)
			}
			buffer := NewTelemetryBufferWithExporter(TelemetryBufferOptions{
				Capacity: template.capacity, BatchSize: template.batchSize,
				MaxRetryAttempts: 1, BatchDelay: -1, Logger: template.logger,
			}, template.exporter)
			ctx := context.WithValue(r.Context(), requestTelemetryKey{}, buffer)
			err := next(w, r.WithContext(ctx))
			if template.now().UnixNano() < pausedUntil.Load() {
				return err
			}
			flush, cancel := context.WithTimeout(ctx, 2*time.Second)
			defer cancel()
			for range 4 {
				if flush.Err() != nil || buffer.PendingCount() == 0 || buffer.FlushOnce(flush) == 0 {
					break
				}
			}
			// A canceled request says nothing about the store; only its own deadline does.
			if errors.Is(flush.Err(), context.DeadlineExceeded) && ctx.Err() == nil {
				pausedUntil.Store(template.now().Add(telemetryPause).UnixNano())
				template.logger.Warn("Telemetry export paused after a timeout", "pause_seconds", int(telemetryPause.Seconds()))
			}
			return err
		}
	}
}
