package reader

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"net/http"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
	turso "turso.tech/database/tursogo-serverless"
)

// pdsStatusFromPool permits one retry of this single, pure SELECT after a lost
// backend session. The retained Turso driver invalidates the failed connection;
// database/sql checks it in before the next checkout. Accepting only *sql.DB
// excludes transaction reads and all mutation paths from this recovery policy.
// The readiness middleware and status handler each retain their own lookup.
func pdsStatusFromPool(ctx context.Context, pool *sql.DB, viewer string) (readstate.Status, error) {
	status, err := pdsStatus(ctx, pool, viewer)
	if err == nil || ctx.Err() != nil || !lostStatusSession(err) {
		return status, err
	}
	kind, code := sqlitedb.ErrorDiagnostic(err)
	slog.WarnContext(ctx, "Retrying reader status lookup", "phase", "read-state-status",
		"attempt", 2, "error_kind", kind, "error_code", code)
	return pdsStatus(ctx, pool, viewer)
}

func lostStatusSession(err error) bool {
	if errors.Is(err, turso.ErrSessionLost) {
		return true
	}
	var response *turso.HTTPError
	return errors.As(err, &response) && response.StatusCode == http.StatusNotFound
}
