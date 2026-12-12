package podcasts

import (
	"context"
	"database/sql"
	"errors"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

// Catalog tables use names distinct from the retired podcast_* tables that the
// reader migration deletes. They hold only public feed projections and the
// public show IDs a viewer asked to keep fresh; listener state lives in the
// viewer's personal Space and private feeds are never stored.
func Migrate(ctx context.Context, db *sqlitedb.DB) error {
	return db.Migrate(ctx, []sqlitedb.Migration{{ID: "podcast-catalog-v1", Apply: migrateCatalog}})
}

func migrateCatalog(tx *sql.Tx) error {
	return sqlitedb.ExecAll(tx,
		`CREATE TABLE IF NOT EXISTS podcast_catalog_shows (
			id TEXT PRIMARY KEY,
			feed_url TEXT UNIQUE,
			source_kind TEXT NOT NULL CHECK(source_kind IN ('rss','atproto')),
			source_uri TEXT UNIQUE,
			show_json TEXT NOT NULL,
			updated_at REAL NOT NULL,
			refreshed_at REAL NOT NULL DEFAULT 0,
			failures INTEGER NOT NULL DEFAULT 0
		)`,
		`CREATE TABLE IF NOT EXISTS podcast_catalog_episodes (
			id TEXT PRIMARY KEY,
			show_id TEXT NOT NULL REFERENCES podcast_catalog_shows(id) ON DELETE CASCADE,
			guid TEXT,
			episode_json TEXT NOT NULL,
			published_at REAL NOT NULL,
			updated_at REAL NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS podcast_catalog_episodes_show_page ON podcast_catalog_episodes(show_id,published_at DESC,id DESC)`,
		`CREATE UNIQUE INDEX IF NOT EXISTS podcast_catalog_episodes_guid ON podcast_catalog_episodes(show_id,guid) WHERE guid IS NOT NULL`,
		`CREATE TABLE IF NOT EXISTS podcast_catalog_aliases (
			alias TEXT PRIMARY KEY,
			canonical_id TEXT NOT NULL,
			entity_kind TEXT NOT NULL CHECK(entity_kind IN ('show','episode'))
		)`,
		`CREATE TABLE IF NOT EXISTS podcast_catalog_enrollments (
			viewer_did TEXT NOT NULL,
			show_id TEXT NOT NULL REFERENCES podcast_catalog_shows(id) ON DELETE CASCADE,
			updated_at REAL NOT NULL,
			PRIMARY KEY(viewer_did,show_id)
		)`,
		`CREATE INDEX IF NOT EXISTS podcast_catalog_enrollments_show ON podcast_catalog_enrollments(show_id,updated_at)`,
	)
}

// VerifySchema reports whether the catalog tables exist without creating them.
func VerifySchema(ctx context.Context, db *sqlitedb.DB) error {
	var count int
	err := db.Reader().QueryRowContext(ctx, `SELECT count(*) FROM sqlite_schema WHERE type='table' AND name IN
		('podcast_catalog_shows','podcast_catalog_episodes','podcast_catalog_aliases','podcast_catalog_enrollments')`).Scan(&count)
	if err == nil && count != 4 {
		err = errMissingSchema
	}
	return err
}

var errMissingSchema = errors.New("podcast catalog schema is not initialized")
