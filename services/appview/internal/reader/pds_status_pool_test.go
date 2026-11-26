package reader

import (
	"bytes"
	"context"
	"database/sql"
	"database/sql/driver"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"testing"

	turso "turso.tech/database/tursogo-serverless"
)

type statusRoundTrip func(*http.Request) (*http.Response, error)

func (f statusRoundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestOfficialRetainedDriverDiscardsHTTP404SessionBeforeStatusRetry(t *testing.T) {
	var opened, queries int
	transport := statusRoundTrip(func(r *http.Request) (*http.Response, error) {
		var request struct {
			Baton    *string                 `json:"baton"`
			Requests []struct{ Type string } `json:"requests"`
			Batch    struct {
				Steps []struct{ Stmt struct{ SQL string } } `json:"steps"`
			} `json:"batch"`
		}
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			return nil, err
		}
		baton := ""
		if request.Baton == nil {
			opened++
			baton = fmt.Sprintf("session-%d", opened)
		} else {
			baton = *request.Baton
		}
		status, body := http.StatusOK, ""
		if r.URL.Path == "/v3/pipeline" {
			results := []map[string]any{}
			for _, operation := range request.Requests {
				if operation.Type != "store_sql" && operation.Type != "get_autocommit" && operation.Type != "close" {
					t.Errorf("unexpected pipeline operation %s", operation.Type)
				}
				response := map[string]any{"type": operation.Type, "is_autocommit": true}
				results = append(results, map[string]any{"type": "ok", "response": response})
			}
			encoded, _ := json.Marshal(map[string]any{"baton": baton, "results": results})
			body = string(encoded)
		} else if r.URL.Path == "/v3/cursor" {
			queries++
			if len(request.Batch.Steps) == 0 || !strings.HasPrefix(request.Batch.Steps[0].Stmt.SQL, "SELECT legacy_revision,manifest,manifest_cid,projection_ready") {
				t.Fatal("status recovery sent a different SQL operation")
			}
			if baton == "session-1" {
				status, body = http.StatusNotFound, `{"error":"expired synthetic session"}`
			} else {
				body = fmt.Sprintf("{\"baton\":%q}\n", baton) +
					`{"type":"step_begin","step":0,"cols":[{"name":"legacy_revision"},{"name":"manifest"},{"name":"manifest_cid"},{"name":"projection_ready"}]}` + "\n" +
					`{"type":"row","row":[{"type":"integer","value":"7"},{"type":"null"},{"type":"text","value":"confirmed-cid"},{"type":"integer","value":"1"}]}` + "\n" +
					`{"type":"step_end","affected_row_count":0}` + "\n" +
					`{"type":"step_begin","step":1,"cols":[]}` + "\n" + `{"type":"step_end","affected_row_count":0}` + "\n"
			}
		} else {
			t.Fatal("unexpected driver endpoint")
		}
		return &http.Response{StatusCode: status, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	connector := turso.NewConnector("https://status-fixture.example", "synthetic-token").
		WithHTTPClient(&http.Client{Transport: transport}).WithSessionRetention()
	pool := sql.OpenDB(connector)
	pool.SetMaxOpenConns(1)
	pool.SetMaxIdleConns(1)
	t.Cleanup(func() { _ = pool.Close() })
	status, err := pdsStatusFromPool(t.Context(), pool, testViewer)
	if err != nil || !status.ProjectionReady || opened != 2 || queries != 2 {
		t.Fatalf("official driver did not discard the failed session: opened=%d queries=%d error=%v", opened, queries, err)
	}
}

func TestStatusRecoveryLogsOnlyBoundedDiagnostics(t *testing.T) {
	var output bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&output, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	f := &statusPoolFixture{failures: []error{&turso.HTTPError{StatusCode: 404, Message: "private SQL secret-token provider-url"}}, ready: true}
	if _, err := pdsStatusFromPool(t.Context(), statusPool(t, f), testViewer); err != nil {
		t.Fatal(err)
	}
	var record map[string]any
	if err := json.Unmarshal(output.Bytes(), &record); err != nil {
		t.Fatal(err)
	}
	if record["phase"] != "read-state-status" || record["attempt"] != float64(2) || record["error_kind"] != "http" || record["error_code"] != "404" {
		t.Fatal("bounded recovery diagnostic missing")
	}
	for _, forbidden := range []string{"private", "SQL", "secret-token", "provider-url", testViewer} {
		if strings.Contains(output.String(), forbidden) {
			t.Fatal("status recovery leaked private details")
		}
	}
}

// A real database/sql pool must discard the invalid retained session before
// recovery. The fixture rejects transactions and every statement except status.
type statusPoolFixture struct {
	mu                      sync.Mutex
	failures                []error
	connections, queries    int
	writes, transactions    int
	ready                   bool
	cancelAfterFirstFailure context.CancelFunc
}

func (f *statusPoolFixture) Connect(context.Context) (driver.Conn, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.connections++
	return &statusPoolConnection{fixture: f, valid: true}, nil
}
func (f *statusPoolFixture) Driver() driver.Driver { return statusPoolDriver{} }

type statusPoolDriver struct{}

func (statusPoolDriver) Open(string) (driver.Conn, error) { return nil, errors.New("unexpected Open") }

type statusPoolConnection struct {
	fixture *statusPoolFixture
	valid   bool
}

func (c *statusPoolConnection) Prepare(string) (driver.Stmt, error) {
	return nil, errors.New("unexpected Prepare")
}
func (c *statusPoolConnection) Close() error  { c.valid = false; return nil }
func (c *statusPoolConnection) IsValid() bool { return c.valid }
func (c *statusPoolConnection) Begin() (driver.Tx, error) {
	c.fixture.mu.Lock()
	defer c.fixture.mu.Unlock()
	c.fixture.transactions++
	return nil, errors.New("unexpected transaction")
}
func (c *statusPoolConnection) ExecContext(context.Context, string, []driver.NamedValue) (driver.Result, error) {
	c.fixture.mu.Lock()
	defer c.fixture.mu.Unlock()
	c.fixture.writes++
	return nil, errors.New("unexpected write")
}
func (c *statusPoolConnection) QueryContext(_ context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	f := c.fixture
	f.mu.Lock()
	defer f.mu.Unlock()
	if !strings.HasPrefix(query, "SELECT legacy_revision,manifest,manifest_cid,projection_ready") ||
		!strings.Contains(query, "FROM appview_pds_read_state_authority WHERE viewer_did=?") ||
		len(args) != 1 || args[0].Value != testViewer {
		return nil, errors.New("unexpected status query")
	}
	f.queries++
	if f.queries <= len(f.failures) && f.failures[f.queries-1] != nil {
		// This matches the official retained driver's non-2xx failure contract.
		c.valid = false
		if f.queries == 1 && f.cancelAfterFirstFailure != nil {
			f.cancelAfterFirstFailure()
		}
		return nil, f.failures[f.queries-1]
	}
	return &statusPoolRows{ready: f.ready}, nil
}

type statusPoolRows struct {
	ready, read bool
}

func (*statusPoolRows) Columns() []string {
	return []string{"legacy_revision", "manifest", "manifest_cid", "projection_ready"}
}
func (*statusPoolRows) Close() error { return nil }
func (r *statusPoolRows) Next(values []driver.Value) error {
	if r.read {
		return io.EOF
	}
	r.read = true
	copy(values, []driver.Value{int64(7), nil, "confirmed-cid", r.ready})
	return nil
}

func statusPool(t *testing.T, fixture *statusPoolFixture) *sql.DB {
	t.Helper()
	pool := sql.OpenDB(fixture)
	pool.SetMaxOpenConns(1)
	pool.SetMaxIdleConns(1)
	t.Cleanup(func() { _ = pool.Close() })
	return pool
}

func TestStatusPoolRecoversOnlyLostSessionsOnFreshConnection(t *testing.T) {
	for _, failure := range []error{
		fmt.Errorf("wrapped: %w", &turso.HTTPError{StatusCode: 404}),
		fmt.Errorf("wrapped: %w", turso.ErrSessionLost),
	} {
		f := &statusPoolFixture{failures: []error{failure}, ready: true}
		status, err := pdsStatusFromPool(t.Context(), statusPool(t, f), testViewer)
		if err != nil || !status.ProjectionReady || status.ManifestCID == nil || *status.ManifestCID != "confirmed-cid" {
			t.Fatalf("fresh status did not recover: %v", err)
		}
		if f.queries != 2 || f.connections != 2 || f.writes != 0 || f.transactions != 0 {
			t.Fatalf("recovery did not use two pure reads on fresh connections: %+v", f)
		}
	}
}

func TestStatusPoolKeepsFreshNotReadyStatus(t *testing.T) {
	f := &statusPoolFixture{failures: []error{&turso.HTTPError{StatusCode: 404}}, ready: false}
	status, err := pdsStatusFromPool(t.Context(), statusPool(t, f), testViewer)
	if err != nil || status.ProjectionReady || f.queries != 2 {
		t.Fatal("recovery changed the authoritative not-ready result")
	}
	// The HTTP gate's existing not-ready->503 contract is exercised by
	// TestReadStateGateRefusesProjectionReadsUntilReady.
}

func TestStatusPoolDoesNotRetryOtherErrorsOrCancelledRequest(t *testing.T) {
	for _, failure := range []error{
		&turso.HTTPError{StatusCode: 401}, &turso.HTTPError{StatusCode: 500},
		&turso.Error{Code: "SQLITE_BUSY"}, context.DeadlineExceeded, errors.New("invalid manifest"),
	} {
		f := &statusPoolFixture{failures: []error{failure}, ready: true}
		_, err := pdsStatusFromPool(t.Context(), statusPool(t, f), testViewer)
		if !errors.Is(err, failure) || f.queries != 1 || f.connections != 1 {
			t.Fatalf("non-session error retried: %T %v", failure, err)
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	f := &statusPoolFixture{failures: []error{&turso.HTTPError{StatusCode: 404}}, cancelAfterFirstFailure: cancel}
	_, err := pdsStatusFromPool(ctx, statusPool(t, f), testViewer)
	if err == nil || f.queries != 1 || f.connections != 1 {
		t.Fatal("cancelled request retried")
	}
}

func TestStatusPoolRetriesOnlyOnce(t *testing.T) {
	failure := &turso.HTTPError{StatusCode: 404}
	f := &statusPoolFixture{failures: []error{failure, failure}, ready: true}
	_, err := pdsStatusFromPool(t.Context(), statusPool(t, f), testViewer)
	if !errors.Is(err, failure) || f.queries != 2 || f.connections != 2 || f.writes != 0 || f.transactions != 0 {
		t.Fatal("status recovery exceeded its single-retry boundary")
	}
}
