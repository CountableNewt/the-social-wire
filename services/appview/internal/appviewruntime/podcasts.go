package appviewruntime

import (
	"context"
	"log/slog"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/config"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/podcasts"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

// podcastService enables the podcast catalog only when PODCASTS_ENABLED=true
// and its tables exist. A remote database that has not been re-initialized
// keeps serving every other route; podcasts stay off until AppView
// --initialize-only adds the catalog tables.
func podcastService(ctx context.Context, env config.Env, db *sqlitedb.DB, repo *atproto.RepoClient, logger *slog.Logger) *podcasts.Service {
	if db == nil || repo == nil || !env.True("PODCASTS_ENABLED") {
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
