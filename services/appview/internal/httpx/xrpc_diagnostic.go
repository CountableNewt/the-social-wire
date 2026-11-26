package httpx

import (
	"log/slog"
	"net/http"
	"strings"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

// Log the registered route, not the request URL, and bounded error diagnostics.
// XRPC envelopes consume the error before the router's error logger can see it.
func logXRPCFailure(r *http.Request, status int, err error) {
	_, route, matched := strings.Cut(r.Pattern, " ")
	operation := "unknown"
	if !matched || !strings.HasPrefix(route, "/xrpc/") {
		route = "unknown"
	} else if !strings.ContainsAny(route, "{}") {
		operation = strings.TrimPrefix(route, "/xrpc/")
	}
	kind, code := sqlitedb.ErrorDiagnostic(err)
	slog.ErrorContext(r.Context(), "XRPC request failed", "operation", operation, "route", route,
		"phase", "response", "status", status, "error_kind", kind, "error_code", code)
}
