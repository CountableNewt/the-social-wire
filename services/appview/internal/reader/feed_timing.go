package reader

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
)

type feedTimingKey struct{}

// Feed phases run sequentially on the handler goroutine. Only fixed operation
// names enter the response or log, since selectors can identify private feeds.
type feedTiming struct {
	*httpx.Recorder
	started, phaseStart time.Time
	phase, total        string
	timings             strings.Builder
}

func setFeedPhase(ctx context.Context, phase string) {
	if t, ok := ctx.Value(feedTimingKey{}).(*feedTiming); ok {
		now := time.Now()
		t.appendDuration(t.phase, now.Sub(t.phaseStart))
		t.phase, t.phaseStart = phase, now
	}
}

func (t *feedTiming) appendDuration(name string, duration time.Duration) {
	if t.timings.Len() != 0 {
		t.timings.WriteString(", ")
	}
	fmt.Fprintf(&t.timings, "%s;dur=%.1f", name, float64(duration)/float64(time.Millisecond))
}

func (t *feedTiming) finish() {
	now := time.Now()
	t.appendDuration(t.phase, now.Sub(t.phaseStart))
	t.appendDuration(t.total, now.Sub(t.started))
	t.Header().Add("Server-Timing", t.timings.String())
}

func (t *feedTiming) WriteHeader(status int) {
	if !t.Written() {
		t.finish()
	}
	t.Recorder.WriteHeader(status)
}

func (t *feedTiming) Write(body []byte) (int, error) {
	if !t.Written() {
		t.WriteHeader(http.StatusOK)
	}
	return t.Recorder.Write(body)
}

func traceFeed(next httpx.Handler) httpx.Handler {
	return func(w http.ResponseWriter, r *http.Request) error {
		start := time.Now()
		t := &feedTiming{Recorder: httpx.Record(w), started: start, phaseStart: start, phase: "admission", total: "appview_feed"}
		r = r.WithContext(context.WithValue(r.Context(), feedTimingKey{}, t))
		err := next(t, r)
		var typed *httpx.Error
		if !t.Written() && errors.Is(err, context.DeadlineExceeded) && !errors.As(err, &typed) {
			err = feedDeadlineResponse(t, r)
		}
		status := t.Status()
		if !t.Written() {
			// The outer HTTP router renders returned errors.
			t.finish()
			if err != nil {
				status = httpx.StatusOf(err)
			}
		}
		if status >= 500 || time.Since(start) >= time.Second {
			slog.WarnContext(r.Context(), "Feed request timing", "request_id", reqctx.RequestID(r.Context()),
				"status", status, "server_timing", t.timings.String())
		}
		return err
	}
}

// traceReadState always logs, unlike traceFeed: bulk marking is infrequent, and
// a quiet success would otherwise leave no record of where its time went.
func traceReadState(operation string, next httpx.Handler) httpx.Handler {
	return func(w http.ResponseWriter, r *http.Request) error {
		start := time.Now()
		t := &feedTiming{Recorder: httpx.Record(w), started: start, phaseStart: start, phase: "admission", total: "read_state_total"}
		r = r.WithContext(context.WithValue(r.Context(), feedTimingKey{}, t))
		err := next(t, r)
		status := t.Status()
		if !t.Written() {
			t.finish()
			if err != nil {
				status = httpx.StatusOf(err)
			}
		}
		slog.InfoContext(r.Context(), "Read-state request timing", "request_id", reqctx.RequestID(r.Context()),
			"operation", operation, "status", status, "server_timing", t.timings.String())
		return err
	}
}
