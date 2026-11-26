package reader

import (
	"context"
	"log/slog"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

func logDatabaseFailure(ctx context.Context, phase string, err error) {
	kind, code := sqlitedb.ErrorDiagnostic(err)
	slog.ErrorContext(ctx, "Reader database request failed", "phase", phase, "error_kind", kind, "error_code", code)
}

// Outcome describes the acknowledged boundary, never permission to replay a
// failed mutation. A write-phase failure can have an unknown commit outcome.
func logMutationFailure(ctx context.Context, operation, phase, outcome string, err error, subphase ...string) {
	if err == nil || httpx.StatusOf(err) < 500 {
		return
	}
	kind, code := sqlitedb.ErrorDiagnostic(err)
	fields := []any{"operation", operation, "phase", phase,
		"write_outcome", outcome, "error_kind", kind, "error_code", code}
	if len(subphase) > 0 {
		fields = append(fields, "subphase", subphase[0])
	}
	slog.ErrorContext(ctx, "Reader mutation failed", fields...)
}
