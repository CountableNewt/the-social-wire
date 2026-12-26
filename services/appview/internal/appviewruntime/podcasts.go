package appviewruntime

import (
	"context"
	"log/slog"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/podcasts"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

// A missing catalog schema must not prevent unrelated routes from serving.
func podcastService(ctx context.Context, db *sqlitedb.DB, repo *atproto.RepoClient, logger *slog.Logger) *podcasts.Service {
	if db == nil || repo == nil {
		return nil
	}
	if err := podcasts.VerifySchema(ctx, db); err != nil {
		if logger != nil {
			logger.Warn("Podcasts disabled until the catalog schema is initialized")
		}
		return nil
	}
	return podcasts.New(db, repo)
}
