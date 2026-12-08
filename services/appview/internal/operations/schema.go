package operations

import (
	"context"
	"database/sql"
	"strings"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

// Migrate creates or upgrades the operations schema exactly as
// SQLiteOperationsStore.init did, in one write transaction. It is idempotent
// against a Swift-created file and never drops data.
func Migrate(ctx context.Context, db *sqlitedb.DB) error {
	return db.Write(ctx, migrate)
}

func migrate(tx *sql.Tx) error {
	if _, err := tx.Exec(schemaTables); err != nil {
		return err
	}
	if err := migrateInboxFilteredScope(tx); err != nil {
		return err
	}
	for _, table := range []string{
		"operations_metric_rollups", "operations_trace_spans",
		"appview_ingestion_stream_state", "appview_ingestion_gaps",
	} {
		if err := addColumnIfMissing(tx, table, "environment", "TEXT NOT NULL DEFAULT '__legacy_unscoped__'"); err != nil {
			return err
		}
	}
	for _, column := range additiveColumns {
		if err := addColumnIfMissing(tx, column[0], column[1], column[2]); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(lifecycleBackfillSQL); err != nil {
		return err
	}
	if _, err := tx.Exec(schemaIndexes); err != nil {
		return err
	}
	return dropChangeEventTriggers(tx)
}

// additiveColumns are the guarded ALTER TABLE steps, in Swift's order.
var additiveColumns = [][3]string{
	{"appview_ingestion_stream_state", "version", "INTEGER NOT NULL DEFAULT 0"},
	{"appview_ingestion_stream_state", "queue_capacity", "INTEGER"},
	{"appview_ingestion_stream_state", "queue_overflow_total", "INTEGER"},
	{"appview_ingestion_stream_state", "queue_observed_at", "TEXT"},
	{"appview_ingestion_stream_state", "transport_heartbeat_at", "TEXT"},
	{"appview_ingestion_stream_state", "last_indexed_mutation_at", "TEXT"},
	{"appview_ingestion_stream_state", "projection_watermark", "TEXT"},
	{"appview_ingestion_stream_state", "validation_watermark", "TEXT"},
	{"appview_ingestion_gaps", "version", "INTEGER NOT NULL DEFAULT 0"},
	{"appview_ingestion_gaps", "expires_at", "TEXT"},
}

func addColumnIfMissing(tx *sql.Tx, table, column, definition string) error {
	exists, err := sqlitedb.ColumnExists(tx, table, column)
	if err != nil || exists {
		return err
	}
	_, err = tx.Exec("ALTER TABLE " + table + " ADD COLUMN " + column + " " + definition)
	return err
}

func tableSQL(tx *sql.Tx, table string) (string, error) {
	var definition sql.NullString
	err := tx.QueryRow(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`, table).Scan(&definition)
	if err == sql.ErrNoRows {
		return "", nil
	}
	return definition.String, err
}

func migrateInboxFilteredScope(tx *sql.Tx) error {
	definition, err := tableSQL(tx, "appview_ingestion_inbox")
	if err != nil || strings.Contains(definition, "'filtered_scope'") {
		return err
	}
	hasPolicy, err := sqlitedb.ColumnExists(tx, "appview_ingestion_inbox", "filtered_scope_policy")
	if err != nil {
		return err
	}
	hasAt, err := sqlitedb.ColumnExists(tx, "appview_ingestion_inbox", "filtered_scope_at")
	if err != nil {
		return err
	}
	if _, err := tx.Exec(inboxRebuildCreateSQL); err != nil {
		return err
	}
	copySQL := inboxCopyLegacySQL
	if hasPolicy && hasAt {
		copySQL = inboxCopyWithFilteredSQL
	}
	if _, err := tx.Exec(copySQL); err != nil {
		return err
	}
	_, err = tx.Exec(inboxRebuildFinishSQL)
	return err
}

// dropChangeEventTriggers removes the triggers that fed the retired
// operations_change_events table, so writes to retained tables never reference it.
func dropChangeEventTriggers(tx *sql.Tx) error {
	for _, table := range []string{
		"operations_service_state", "appview_ingestion_stream_state", "appview_ingestion_gaps",
		"appview_jetstream_endpoints", "operations_commands", "appview_backfill_jobs", "operations_alerts",
	} {
		for _, operation := range []string{"insert", "update"} {
			if _, err := tx.Exec("DROP TRIGGER IF EXISTS operations_change_" + table + "_" + operation); err != nil {
				return err
			}
		}
	}
	return nil
}
