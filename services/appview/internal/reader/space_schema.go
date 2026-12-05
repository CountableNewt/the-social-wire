package reader

import (
	"context"
	"database/sql"
	"fmt"
	"strings"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

const SpaceSchemaVersion = "appview-spaces-v1"

var spaceSchemaTables = []struct {
	name, ddl string
	columns   []string
	primary   []int
}{
	{"appview_personal_configuration", `CREATE TABLE IF NOT EXISTS appview_personal_configuration(viewer_did TEXT PRIMARY KEY)`, []string{"viewer_did"}, []int{1}},
	{"appview_space_read_state_migration", `CREATE TABLE IF NOT EXISTS appview_space_read_state_migration(viewer_did TEXT PRIMARY KEY, legacy_revision INTEGER NOT NULL)`, []string{"viewer_did", "legacy_revision"}, []int{1, 0}},
	{"appview_space_journal_commits", `CREATE TABLE IF NOT EXISTS appview_space_journal_commits(viewer_did TEXT NOT NULL, uri TEXT NOT NULL, cid TEXT NOT NULL, PRIMARY KEY(viewer_did,uri))`, []string{"viewer_did", "uri", "cid"}, []int{1, 2, 0}},
}

func spaceFenceDDL(table, op string) (string, string) {
	row := "NEW"
	if op == "DELETE" {
		row = "OLD"
	}
	name := "space_fence_" + table + "_" + op
	return name, `CREATE TRIGGER IF NOT EXISTS ` + name + ` BEFORE ` + op + ` ON ` + table + `
 WHEN (SELECT active FROM appview_pds_projection_write WHERE singleton=1)=0
 AND EXISTS(SELECT 1 FROM appview_space_read_state_migration WHERE viewer_did=` + row + `.viewer_did)
 BEGIN SELECT RAISE(ABORT,'SpaceReadStateMigrationInProgress'); END`
}

// MigrateSpaces is a narrowly additive, transactional release preparation. It
// never clears readiness, rewrites data, changes existing triggers or opens the
// scheduling store. The existing v3 runtime remains valid throughout.
func MigrateSpaces(ctx context.Context, db *sqlitedb.DB) error {
	return db.Write(ctx, func(tx *sql.Tx) error {
		var version string
		if err := tx.QueryRowContext(ctx, "SELECT version FROM appview_schema_readiness WHERE singleton=1").Scan(&version); err != nil {
			return err
		}
		if version != "appview-turso-v3" {
			return fmt.Errorf("unsupported base AppView schema")
		}
		for _, table := range spaceSchemaTables {
			if _, err := tx.ExecContext(ctx, table.ddl); err != nil {
				return err
			}
		}
		for _, table := range []string{"read_marks", "appview_unread_overrides", "appview_publication_read_floors"} {
			for _, op := range []string{"INSERT", "UPDATE", "DELETE"} {
				_, ddl := spaceFenceDDL(table, op)
				if _, err := tx.ExecContext(ctx, ddl); err != nil {
					return err
				}
			}
		}
		return VerifySpacesSchema(ctx, tx)
	})
}

type spaceSchemaQuerier interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

// VerifySpacesSchema is read-only and belongs in the new serving readiness
// checks after the Development-first additive preparation has succeeded.
func VerifySpacesSchema(ctx context.Context, db spaceSchemaQuerier) error {
	for _, table := range spaceSchemaTables {
		rows, err := db.QueryContext(ctx, "PRAGMA table_info("+table.name+")")
		if err != nil {
			return err
		}
		count := 0
		for rows.Next() {
			var id, notNull, pk int
			var name, kind string
			var def any
			if err = rows.Scan(&id, &name, &kind, &notNull, &def, &pk); err != nil {
				rows.Close()
				return err
			}
			wantType := "TEXT"
			if name == "legacy_revision" {
				wantType = "INTEGER"
			}
			required := name != "viewer_did" || table.name == "appview_space_journal_commits"
			if count >= len(table.columns) || id != count || name != table.columns[count] || kind != wantType || (required && notNull != 1) || pk != table.primary[count] {
				rows.Close()
				return fmt.Errorf("invalid Spaces table shape: %s", table.name)
			}
			count++
		}
		err = rows.Err()
		rows.Close()
		if err != nil {
			return err
		}
		if count != len(table.columns) {
			return fmt.Errorf("missing Spaces table: %s", table.name)
		}
	}
	normalize := func(value string) string {
		return strings.ReplaceAll(strings.Join(strings.Fields(strings.ToLower(value)), ""), "ifnotexists", "")
	}
	for _, table := range []string{"read_marks", "appview_unread_overrides", "appview_publication_read_floors"} {
		for _, op := range []string{"INSERT", "UPDATE", "DELETE"} {
			name, want := spaceFenceDDL(table, op)
			var got string
			if err := db.QueryRowContext(ctx, "SELECT sql FROM sqlite_schema WHERE type='trigger' AND name=?", name).Scan(&got); err != nil {
				return err
			}
			if normalize(got) != normalize(want) {
				return fmt.Errorf("invalid Spaces fence: %s", name)
			}
		}
	}
	return nil
}
