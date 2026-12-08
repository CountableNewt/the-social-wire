package drafts

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"strconv"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

// Carry only the HTTP status across layers, never the upstream response or URL.
type blobReadStatus int

func (blobReadStatus) Error() string { return "private object read failed" }
func (blobReadStatus) Unwrap() error { return errUnavailable }

func logAttachmentFailure(ctx context.Context, phase string, err error) {
	kind, code := sqlitedb.ErrorDiagnostic(err)
	var status blobReadStatus
	switch {
	case ctx.Err() != nil:
		kind, code = sqlitedb.ErrorDiagnostic(ctx.Err())
	case errors.Is(err, os.ErrNotExist) && phase == "object_read":
		kind, code = "storage", "OBJECT_NOT_FOUND"
	case errors.As(err, &status) && status >= 100 && status <= 599:
		kind, code = "http", strconv.Itoa(int(status))
	}
	slog.ErrorContext(ctx, "Private draft attachment download failed", "phase", phase, "error_kind", kind, "error_code", code)
}
