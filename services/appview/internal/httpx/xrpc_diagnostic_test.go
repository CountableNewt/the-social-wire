package httpx

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"testing"

	turso "turso.tech/database/tursogo-serverless"
)

func TestXRPCServerFailureLogsSafeCauseAndPreservesGenericEnvelope(t *testing.T) {
	var output bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&output, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })

	rt := NewRouter()
	group := rt.Group(XRPCErrors())
	group.Post("/xrpc/app.thesocialwire.appview.markAllRead", func(w http.ResponseWriter, r *http.Request) error {
		return fmt.Errorf("private SQL and secret-key: %w", &turso.HTTPError{StatusCode: 404, Message: "private provider body secret-key"})
	})
	response := serve(rt, http.MethodPost, "/xrpc/app.thesocialwire.appview.markAllRead?token=secret-key&publication=private")
	if response.Code != 500 || response.Body.String() != `{"error":"InternalServerError","message":"The request could not be completed."}` {
		t.Fatalf("public failure changed: %d %s", response.Code, response.Body)
	}
	var record map[string]any
	if err := json.Unmarshal(output.Bytes(), &record); err != nil {
		t.Fatal(err)
	}
	for key, expected := range map[string]string{
		"msg": "XRPC request failed", "operation": "app.thesocialwire.appview.markAllRead",
		"route": "/xrpc/app.thesocialwire.appview.markAllRead", "phase": "response", "error_kind": "http", "error_code": "404",
	} {
		if record[key] != expected {
			t.Fatalf("missing safe %s: %v", key, record[key])
		}
	}
	if record["status"] != float64(500) {
		t.Fatal("public status missing from diagnostic")
	}
	for _, forbidden := range []string{"private", "secret-key", "SQL", "provider body", "?token="} {
		if strings.Contains(output.String(), forbidden) {
			t.Fatal("private error or request details logged")
		}
	}
}

func TestXRPCClientFailuresDoNotEmitServerFailureDiagnostics(t *testing.T) {
	var output bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&output, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	rt := NewRouter()
	group := rt.Group(XRPCErrors())
	group.Get("/xrpc/app.test.denied", func(w http.ResponseWriter, r *http.Request) error {
		return Errorf(http.StatusForbidden, "Permission required")
	})
	response := serve(rt, http.MethodGet, "/xrpc/app.test.denied")
	if response.Code != 403 || output.Len() != 0 {
		t.Fatalf("client error logged as a server failure: %d", response.Code)
	}
}
