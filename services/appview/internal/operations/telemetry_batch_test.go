package operations

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

func TestGroupedTelemetryPreservesRowsAndRollsBack(t *testing.T) {
	store := newTestStore(t, "dev")
	now := time.Now().UTC()
	signals := []Signal{}
	for _, value := range []float64{3, 1, 5} {
		signals = append(signals, MetricSignal(MetricSample{Name: "batch", Value: value, RecordedAt: now}))
	}
	for i := range 2 {
		signals = append(signals, EventSignal(Event{ID: "event", Environment: "dev", Name: fmt.Sprintf("event-%d", i), Attributes: map[string]string{"authorization": "secret", "route_template": "/safe"}}), SpanSignal(TraceSpan{ID: "span", Environment: "dev", StartedAt: now, ExpiresAt: now.Add(time.Hour), Attributes: map[string]string{"authorization": "secret"}}))
	}
	if err := store.RecordTelemetryBatch(t.Context(), signals); err != nil {
		t.Fatal(err)
	}
	var count int
	var sum, min, max float64
	if err := store.db.Reader().QueryRow(`SELECT sample_count,value_sum,value_min,value_max FROM operations_metric_rollups`).Scan(&count, &sum, &min, &max); err != nil || count != 3 || sum != 9 || min != 1 || max != 5 {
		t.Fatalf("rollup changed: %d %v %v %v err=%v", count, sum, min, max, err)
	}
	for _, table := range []string{"operations_events", "operations_trace_spans"} {
		var attrs string
		if err := store.db.Reader().QueryRow(`SELECT COUNT(*),attributes FROM `+table).Scan(&count, &attrs); err != nil || count != 1 || strings.Contains(attrs, "secret") {
			t.Fatalf("dedup/redaction failed for %s: count=%d err=%v", table, count, err)
		}
	}
	var eventName string
	if err := store.db.Reader().QueryRow(`SELECT event_name FROM operations_events`).Scan(&eventName); err != nil || eventName != "event-0" {
		t.Fatalf("duplicate order changed: %s err=%v", eventName, err)
	}
	if _, err := store.db.Writer().Exec(`CREATE TRIGGER reject_test_span BEFORE INSERT ON operations_trace_spans BEGIN SELECT RAISE(ABORT,'synthetic failure'); END`); err != nil {
		t.Fatal(err)
	}
	if err := store.RecordTelemetryBatch(t.Context(), []Signal{MetricSignal(MetricSample{Name: "rollback", Value: 1}), EventSignal(Event{ID: "rollback", Environment: "dev"}), SpanSignal(TraceSpan{Environment: "dev"})}); err == nil {
		t.Fatal("expected failing span")
	}
	for _, query := range []string{`SELECT COUNT(*) FROM operations_metric_rollups WHERE metric_name='rollback'`, `SELECT COUNT(*) FROM operations_events WHERE id='rollback'`} {
		if err := store.db.Reader().QueryRow(query).Scan(&count); err != nil || count != 0 {
			t.Fatalf("partial batch committed: count=%d err=%v", count, err)
		}
	}
}

type telemetryHTTPTransport func(*http.Request) (*http.Response, error)

func (f telemetryHTTPTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestGroupedTelemetryRetainedDriverHasConstantWireCost(t *testing.T) {
	for _, n := range []int{1, 11, 100} {
		for _, mixed := range []bool{false, true} {
			for _, fail := range []bool{false, true} {
				t.Run(fmt.Sprintf("n%d/mixed%t/fail%t", n, mixed, fail), func(t *testing.T) {
					calls, inserts := 0, 0
					prior := http.DefaultTransport
					http.DefaultTransport = telemetryHTTPTransport(func(r *http.Request) (*http.Response, error) {
						calls++
						var body struct {
							Requests []struct {
								Type string `json:"type"`
							} `json:"requests"`
							Batch struct {
								Steps []struct {
									Stmt struct {
										SQL string `json:"sql"`
									} `json:"stmt"`
								} `json:"steps"`
							} `json:"batch"`
						}
						if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
							t.Fatal(err)
						}
						response := ""
						if r.URL.Path == "/v3/pipeline" {
							results := []map[string]any{}
							for _, q := range body.Requests {
								value := map[string]any{"type": q.Type}
								if q.Type == "get_autocommit" {
									value["is_autocommit"] = true
								}
								results = append(results, map[string]any{"type": "ok", "response": value})
							}
							data, _ := json.Marshal(map[string]any{"baton": "synthetic", "results": results})
							response = string(data)
						} else {
							if strings.HasPrefix(strings.TrimSpace(body.Batch.Steps[0].Stmt.SQL), "INSERT") {
								inserts++
								if fail {
									return &http.Response{StatusCode: 503, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"error":"synthetic"}`))}, nil
								}
							}
							response = `{"baton":"synthetic"}` + "\n" + `{"type":"step_begin","step":0,"cols":[{"name":"value","decltype":"INTEGER"}]}` + "\n" + `{"type":"row","row":[{"type":"integer","value":"1"}]}` + "\n" + `{"type":"step_end","affected_row_count":1}` + "\n" + `{"type":"step_begin","step":1,"cols":[]}` + "\n" + `{"type":"step_end","affected_row_count":0}` + "\n"
						}
						return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(response))}, nil
					})
					defer func() { http.DefaultTransport = prior }()
					db, err := sqlitedb.OpenTurso(context.Background(), "https://synthetic.turso.io", "synthetic-token")
					if err != nil {
						t.Fatal(err)
					}
					defer db.Close()
					// The writer connects lazily; measure a warm instance's batch cost.
					if err := db.Writer().PingContext(t.Context()); err != nil {
						t.Fatal(err)
					}
					store := NewStore(db, "dev", nil)
					signals := []Signal{}
					for range n {
						signals = append(signals, MetricSignal(MetricSample{Name: "batch", Value: 1}))
						if mixed {
							signals = append(signals, EventSignal(Event{Environment: "dev"}), SpanSignal(TraceSpan{Environment: "dev"}))
						}
					}
					calls = 0
					err = store.RecordTelemetryBatch(t.Context(), signals)
					if fail {
						if err == nil || inserts != 1 {
							t.Fatalf("failed write replayed: inserts=%d err=%v", inserts, err)
						}
						return
					}
					want := 3
					if mixed {
						want = 5
					}
					if err != nil || calls != want || inserts != want-2 {
						t.Fatalf("wire cost calls=%d inserts=%d want=%d err=%v", calls, inserts, want, err)
					}
				})
			}
		}
	}
}
