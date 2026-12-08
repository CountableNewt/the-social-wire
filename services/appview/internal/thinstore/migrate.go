package thinstore

import (
	"context"
	"database/sql"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

// Migrate creates or upgrades the reader schema, then removes retired feature
// data. Existing GRDB migration identifiers remain intact.
func Migrate(ctx context.Context, db *sqlitedb.DB) error {
	if err := db.Write(ctx, migrateCore); err != nil {
		return err
	}
	return db.Migrate(ctx, []sqlitedb.Migration{{
		ID:    "retire-gated-feature-tables-v1",
		Apply: dropRetiredFeatureTables,
	}, {
		ID:    "stored-timestamp-microseconds-v1",
		Apply: migrateStoredTimestamps,
	}, {
		ID:    "retire-ingestion-operations-tables-v1",
		Apply: dropRetiredIngestionTables,
	}})
}

// retiredIngestionTables held Jetstream, Tap, incident, backfill and operator
// command state for the retired global ingestion. Nothing reads or writes them;
// they are dropped so initialization no longer carries their schema.
var retiredIngestionTables = []string{
	"appview_ingestion_checkpoints", "appview_jetstream_checkpoints",
	"appview_ingestion_incident_gaps", "appview_ingestion_incidents",
	"appview_ingestion_replay_usage", "appview_ingestion_reconciliation_requests",
	"appview_tap_repo_state", "appview_tap_parity_discrepancies",
	"appview_tap_event_receipts", "appview_tap_repository_registrations",
	"appview_repository_recovery_records", "appview_projection_repair_outbox",
	"appview_jetstream_endpoints", "appview_backfill_jobs", "appview_recovery_failures",
	"operations_commands", "operations_alerts", "operations_audit_events",
	"operations_idempotency_records", "operations_change_events",
	"operations_change_event_watermarks",
}

// retiredIngestionTriggers fed operations_change_events from a retained table.
var retiredIngestionTriggers = []string{
	"operations_change_appview_ingestion_gaps_insert", "operations_change_appview_ingestion_gaps_update",
}

func dropRetiredIngestionTables(tx *sql.Tx) error {
	for _, trigger := range retiredIngestionTriggers {
		if _, err := tx.Exec("DROP TRIGGER IF EXISTS " + trigger); err != nil {
			return err
		}
	}
	for _, table := range retiredIngestionTables {
		if _, err := tx.Exec("DROP TABLE IF EXISTS " + table); err != nil {
			return err
		}
	}
	return nil
}

// Child tables precede their parents. Keep this explicit: future tables with a
// similar prefix must never be deleted merely because of their names.
var retiredFeatureTables = []string{
	"podcast_clips", "podcast_jobs", "podcast_subscriptions", "podcast_episodes",
	"podcast_private_episodes", "podcast_private_shows", "podcast_aliases",
	"podcast_viewer_state", "podcast_shows",
	"appview_circle_edition_cache", "appview_circle_hidden_items", "appview_circle_graph_snapshots",
	"finance_personalized_snapshots", "finance_generations", "finance_catalog_snapshots",
	"finance_instruments", "finance_selection_versions", "finance_selection_sync",
	"finance_selections", "finance_provider_request_budget", "finance_article_analysis",
	"sports_personalized_snapshots", "sports_generations", "sports_catalog_snapshots",
	"sports_entities", "sports_selection_versions", "sports_selection_sync", "sports_selections",
	"sports_provider_request_budget", "sports_article_analysis", "sports_events",
	"sports_provider_refresh", "sports_standings", "sports_schedule_status",
}

func dropRetiredFeatureTables(tx *sql.Tx) error {
	for _, table := range retiredFeatureTables {
		if _, err := tx.Exec("DROP TABLE IF EXISTS " + table); err != nil {
			return err
		}
	}
	return nil
}

func migrateCore(tx *sql.Tx) error {
	if err := sqlitedb.ExecAll(tx,
		`
      CREATE TABLE IF NOT EXISTS content_items (
        uri TEXT PRIMARY KEY,
        cid TEXT NOT NULL,
        author_did TEXT NOT NULL,
        collection TEXT NOT NULL,
        created_at TEXT NOT NULL,
        indexed_at TEXT NOT NULL,
        publication_site TEXT,
        render_json TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
      `,
		`
      CREATE INDEX IF NOT EXISTS idx_content_items_author_collection_created
        ON content_items (author_did, collection, created_at DESC);
      `,
		`
      CREATE INDEX IF NOT EXISTS idx_content_items_expires
        ON content_items (expires_at);
      `,
		`
      CREATE INDEX IF NOT EXISTS idx_content_items_author_expires
        ON content_items (author_did, expires_at);
      `,
		`
      CREATE INDEX IF NOT EXISTS idx_content_items_author_site_expires
        ON content_items (author_did, publication_site, expires_at);
      `,
		`
      CREATE INDEX IF NOT EXISTS idx_content_items_author_created_uri
        ON content_items (author_did, created_at DESC, uri DESC);
      `,
		`
      CREATE INDEX IF NOT EXISTS idx_content_items_author_site_created_uri
        ON content_items (author_did, publication_site, created_at DESC, uri DESC);
      `,
		// Persist only built-in SQLite expressions: sibling services migrate this
		// shared database through connections without our custom collation.
		`
      CREATE INDEX IF NOT EXISTS idx_content_items_author_timestamp_uri
        ON content_items (author_did, `+FeedTimestampSQL("created_at")+` DESC, uri DESC);
      `,
		`
      CREATE INDEX IF NOT EXISTS idx_content_items_author_site_timestamp_uri
        ON content_items (author_did, publication_site, `+FeedTimestampSQL("created_at")+` DESC, uri DESC);
      `,
		`
      CREATE INDEX IF NOT EXISTS idx_content_items_timestamp_uri
        ON content_items (`+FeedTimestampSQL("created_at")+` DESC, uri DESC);
      `,
		`
      CREATE TABLE IF NOT EXISTS read_marks (
        viewer_did TEXT NOT NULL,
        subject_uri TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (viewer_did, subject_uri)
      );
      `,
		`
      CREATE INDEX IF NOT EXISTS idx_read_marks_viewer_created
        ON read_marks (viewer_did, created_at DESC);
      `,
		`
      CREATE INDEX IF NOT EXISTS idx_read_marks_cleanup
        ON read_marks (created_at, viewer_did, subject_uri);
      `,
	); err != nil {
		return err
	}
	if err := sqlitedb.ExecAll(tx,
		`
      CREATE TABLE IF NOT EXISTS appview_ingestion_inbox (
        environment TEXT NOT NULL,
        source_generation TEXT NOT NULL,
        seq INTEGER NOT NULL,
        source_host TEXT NOT NULL,
        cursor_kind TEXT NOT NULL,
        event_kind TEXT NOT NULL,
        repo_did TEXT NOT NULL,
        collection TEXT,
        operation TEXT,
        repo_rev TEXT,
        record_key TEXT,
        record_cid TEXT,
        payload TEXT NOT NULL,
        event_time TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        attempt_count INTEGER NOT NULL DEFAULT 0,
        next_attempt_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        lease_owner TEXT,
        lease_token TEXT,
        lease_expires_at TEXT,
        failure_category TEXT,
        failure_reason TEXT,
        staged_at TEXT NOT NULL,
        applied_at TEXT,
        dead_lettered_at TEXT,
        reconciled_at TEXT,
        filtered_scope_policy TEXT,
        filtered_scope_at TEXT,
        expires_at TEXT,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (environment, source_generation, seq)
      );
      `,
	); err != nil {
		return err
	}
	if err := migrateIngestionInboxScopeFilterColumnsIfNeeded(tx); err != nil {
		return err
	}
	if err := sqlitedb.ExecAll(tx,
		`
      CREATE INDEX IF NOT EXISTS idx_appview_ingestion_inbox_claim
        ON appview_ingestion_inbox
          (environment, source_generation, status, next_attempt_at, lease_expires_at, seq);
      `,
		`
      CREATE INDEX IF NOT EXISTS idx_appview_ingestion_inbox_repo_fifo
        ON appview_ingestion_inbox (environment, source_generation, repo_did, seq, status);
      `,
		`
      CREATE TABLE IF NOT EXISTS appview_ingestion_leases (
        environment TEXT NOT NULL,
        lease_name TEXT NOT NULL,
        source_generation TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        fencing_token INTEGER NOT NULL,
        acquired_at TEXT NOT NULL,
        lease_expires_at TEXT NOT NULL,
        released_at TEXT,
        updated_at TEXT NOT NULL,
        CHECK (fencing_token > 0),
        PRIMARY KEY (environment, lease_name)
      );
      `,
	); err != nil {
		return err
	}
	if err := sqlitedb.ExecAll(tx,
		`
      CREATE TABLE IF NOT EXISTS rss_feed_fetch_metadata (
        feed_url TEXT PRIMARY KEY,
        etag TEXT,
        last_modified TEXT,
        last_poll_at TEXT,
        backoff_until TEXT,
        consecutive_error_count INTEGER NOT NULL DEFAULT 0
      );
      `,
		`
      CREATE INDEX IF NOT EXISTS idx_rss_feed_fetch_metadata_backoff
        ON rss_feed_fetch_metadata (backoff_until);
      `,
		`
      CREATE TABLE IF NOT EXISTS appview_publication_scopes (
        viewer_did TEXT NOT NULL,
        publication_id TEXT NOT NULL,
        author_did TEXT NOT NULL,
        publication_at_uri TEXT,
        publication_scope_at_uris TEXT NOT NULL,
        publication_site_urls TEXT NOT NULL,
        scope_keys TEXT NOT NULL,
        section_keys TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (viewer_did, publication_id)
      );
      `,
		`
      CREATE INDEX IF NOT EXISTS idx_appview_publication_scopes_author
        ON appview_publication_scopes (author_did);
      `,
		`
      CREATE TABLE IF NOT EXISTS appview_viewer_feeds (
        viewer_did TEXT NOT NULL,
        feed_kind TEXT NOT NULL,
        feed_id TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL,
        PRIMARY KEY (viewer_did, feed_kind, feed_id)
      );
      `,
		`
      CREATE TABLE IF NOT EXISTS appview_feed_publications (
        viewer_did TEXT NOT NULL,
        feed_kind TEXT NOT NULL,
        feed_id TEXT NOT NULL DEFAULT '',
        publication_id TEXT NOT NULL,
        PRIMARY KEY (viewer_did, feed_kind, feed_id, publication_id),
        FOREIGN KEY (viewer_did, feed_kind, feed_id)
          REFERENCES appview_viewer_feeds (viewer_did, feed_kind, feed_id)
          ON DELETE CASCADE
      );
      `,
		`
      CREATE INDEX IF NOT EXISTS idx_appview_feed_publications_scope
        ON appview_feed_publications (viewer_did, feed_kind, feed_id, publication_id);
      `,
		`
      CREATE INDEX IF NOT EXISTS idx_appview_publication_scopes_viewer
        ON appview_publication_scopes (viewer_did);
      `,
		`
      CREATE TABLE IF NOT EXISTS appview_unread_counters (
        viewer_did TEXT NOT NULL,
        publication_id TEXT NOT NULL,
        unread_count INTEGER NOT NULL,
        generation INTEGER NOT NULL,
        accuracy TEXT NOT NULL,
        dirty INTEGER NOT NULL DEFAULT 0,
        counted_at TEXT NOT NULL,
        PRIMARY KEY (viewer_did, publication_id)
      );
      `,
		`
      CREATE INDEX IF NOT EXISTS idx_appview_unread_counters_dirty
        ON appview_unread_counters (dirty, counted_at);
      `,
		`
      CREATE TABLE IF NOT EXISTS appview_publication_read_floors (
        viewer_did TEXT NOT NULL,
        publication_id TEXT NOT NULL,
        read_floor_at TEXT NOT NULL,
        read_floor_uri TEXT,
        generation INTEGER NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (viewer_did, publication_id)
      );
      `,
	); err != nil {
		return err
	}
	hasFloorURI, err := sqlitedb.ColumnExists(tx, "appview_publication_read_floors", "read_floor_uri")
	if err != nil {
		return err
	}
	if !hasFloorURI {
		if _, err := tx.Exec("ALTER TABLE appview_publication_read_floors ADD COLUMN read_floor_uri TEXT"); err != nil {
			return err
		}
	}
	return sqlitedb.ExecAll(tx, `
      CREATE TABLE IF NOT EXISTS appview_unread_overrides (
        viewer_did TEXT NOT NULL,
        subject_uri TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (viewer_did, subject_uri)
      );
      CREATE INDEX IF NOT EXISTS idx_appview_unread_overrides_cleanup
        ON appview_unread_overrides (created_at, viewer_did, subject_uri);
      `)
}

func migrateIngestionInboxScopeFilterColumnsIfNeeded(tx *sql.Tx) error {
	for _, column := range []string{"filtered_scope_policy", "filtered_scope_at"} {
		exists, err := sqlitedb.ColumnExists(tx, "appview_ingestion_inbox", column)
		if err != nil {
			return err
		}
		if !exists {
			if _, err := tx.Exec("ALTER TABLE appview_ingestion_inbox ADD COLUMN " + column + " TEXT"); err != nil {
				return err
			}
		}
	}
	return nil
}
