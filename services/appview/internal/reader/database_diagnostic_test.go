package reader

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
	turso "turso.tech/database/tursogo-serverless"
)

func TestReaderDatabaseDiagnosticsNeverLogPrivateProviderDetails(t *testing.T) {
	var output bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&output, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	logDatabaseFailure(context.Background(), "feed", &turso.HTTPError{StatusCode: 404, Message: "SELECT private_secret FROM https://private.example/token"})
	var record map[string]any
	if err := json.Unmarshal(output.Bytes(), &record); err != nil {
		t.Fatal(err)
	}
	if record["phase"] != "feed" || record["error_kind"] != "http" || record["error_code"] != "404" {
		t.Fatal("safe machine diagnostic missing")
	}
	if strings.Contains(output.String(), "private") || strings.Contains(output.String(), "SELECT") {
		t.Fatal("provider details leaked")
	}
	output.Reset()
	logDatabaseFailure(context.Background(), "read-state-status", &turso.Error{Code: "SELECT private_secret", Message: "private URL"})
	if strings.Contains(output.String(), "private") || !strings.Contains(output.String(), "UNKNOWN") {
		t.Fatal("invalid machine code leaked")
	}
}

func TestMutationDiagnosticsPreserveSafePhaseAndWriteOutcome(t *testing.T) {
	var output bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&output, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	for _, tc := range []struct{ phase, outcome string }{
		{"scope-resolution", "not_attempted"}, {"snapshot", "not_attempted"},
		{"write", "unknown"}, {"count-confirmation", "committed"},
	} {
		output.Reset()
		logMutationFailure(context.Background(), "markAllRead", tc.phase, tc.outcome,
			&turso.HTTPError{StatusCode: 404, Message: "private SQL secret-key provider body"})
		var record map[string]any
		if err := json.Unmarshal(output.Bytes(), &record); err != nil {
			t.Fatal(err)
		}
		if record["operation"] != "markAllRead" || record["phase"] != tc.phase || record["write_outcome"] != tc.outcome || record["error_kind"] != "http" || record["error_code"] != "404" {
			t.Fatal("mutation phase or safe cause missing")
		}
		if strings.Contains(output.String(), "private") || strings.Contains(output.String(), "secret-key") || strings.Contains(output.String(), "SQL") {
			t.Fatal("mutation diagnostic leaked provider details")
		}
	}
	output.Reset()
	logMutationFailure(context.Background(), "markAllRead", "write", "unknown", httpx.ErrForbidden)
	logMutationFailure(context.Background(), "markAllRead", "write", "committed", nil)
	if output.Len() != 0 {
		t.Fatal("successful or client-rejected mutation logged as server failure")
	}
}

func TestMarkAllSnapshotFailureLogsBeforeAnyWrite(t *testing.T) {
	db := testReaderDB(t)
	if err := db.Reader().Close(); err != nil {
		t.Fatal(err)
	}
	var output bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&output, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	if _, err := markAll(context.Background(), db, testViewer, nil); err == nil {
		t.Fatal("closed snapshot database unexpectedly succeeded")
	}
	var record map[string]any
	if err := json.Unmarshal(output.Bytes(), &record); err != nil {
		t.Fatal(err)
	}
	if record["phase"] != "snapshot" || record["subphase"] != "begin" || record["write_outcome"] != "not_attempted" {
		t.Fatal("snapshot failure did not preserve its pre-write boundary")
	}
}

func TestMarkAllSnapshotDiagnosticsDistinguishCountsFromFloors(t *testing.T) {
	for _, tc := range []struct {
		phase  string
		scopes []thinstore.PublicationScope
	}{
		{"counts", []thinstore.PublicationScope{{PublicationID: testPub, AuthorDID: testAuthor}}},
		// Empty counts short-circuit, but candidate-site discovery still queries.
		{"newest-floors", nil},
	} {
		t.Run(tc.phase, func(t *testing.T) {
			db := testReaderDB(t)
			if _, err := db.Writer().Exec("DROP TABLE content_items"); err != nil {
				t.Fatal(err)
			}
			var output bytes.Buffer
			previous := slog.Default()
			slog.SetDefault(slog.New(slog.NewJSONHandler(&output, nil)))
			t.Cleanup(func() { slog.SetDefault(previous) })
			if _, err := markAll(t.Context(), db, testViewer, tc.scopes); err == nil {
				t.Fatal("missing content table unexpectedly succeeded")
			}
			var record map[string]any
			if err := json.Unmarshal(output.Bytes(), &record); err != nil {
				t.Fatal(err)
			}
			if record["phase"] != "snapshot" || record["subphase"] != tc.phase || record["write_outcome"] != "not_attempted" {
				t.Fatal("snapshot subphase did not identify the failing read")
			}
		})
	}
}

func TestReadStateDatabaseFailureStillFailsClosedWithDiagnostic(t *testing.T) {
	db := testReaderDB(t)
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	s := &service{db: db}
	called := false
	handler := s.requireReadState(func(http.ResponseWriter, *http.Request) error { called = true; return nil })
	r := httptest.NewRequest(http.MethodGet, "/xrpc/app.thesocialwire.appview.getFeed", nil)
	r = r.WithContext(reqctx.WithAuth(r.Context(), &reqctx.Auth{DID: testViewer}))
	w := httptest.NewRecorder()
	if err := handler(w, r); err != nil {
		t.Fatal(err)
	}
	if called || w.Code != http.StatusServiceUnavailable || !strings.Contains(w.Body.String(), "ReadStateNotReady") {
		t.Fatal("read-state database failure no longer fails closed")
	}
	// Feed failures retain their existing client-facing status mapping.
	deadline := httptest.NewRecorder()
	if err := feedFailure(deadline, r, context.DeadlineExceeded); err != nil {
		t.Fatal(err)
	}
	if deadline.Code != http.StatusGatewayTimeout {
		t.Fatal("feed deadline status changed")
	}
}
