package reader

import (
	"context"
	"testing"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

func spacesSchemaFixture(t *testing.T) *sqlitedb.DB {
	t.Helper()
	db := testReaderDB(t)
	// Model the deployed v3 schema before personal Spaces were introduced.
	for _, table := range []string{"read_marks", "appview_unread_overrides", "appview_publication_read_floors"} {
		for _, op := range []string{"INSERT", "UPDATE", "DELETE"} {
			name, _ := spaceFenceDDL(table, op)
			if _, err := db.Writer().Exec("DROP TRIGGER " + name); err != nil {
				t.Fatal(err)
			}
		}
	}
	for _, table := range spaceSchemaTables {
		if _, err := db.Writer().Exec("DROP TABLE " + table.name); err != nil {
			t.Fatal(err)
		}
	}
	_, err := db.Writer().Exec(`CREATE TABLE appview_schema_readiness(singleton INTEGER PRIMARY KEY,version TEXT,drafts_enabled INTEGER);INSERT INTO appview_schema_readiness VALUES(1,'appview-turso-v3',1)`)
	if err != nil {
		t.Fatal(err)
	}
	return db
}
func TestSpacesSchemaAdditiveRepeatableAndPreservesReadiness(t *testing.T) {
	db := spacesSchemaFixture(t)
	ctx := context.Background()
	if err := VerifySpacesSchema(ctx, db.Reader()); err == nil {
		t.Fatal("unprepared schema accepted")
	}
	for range 2 {
		if err := MigrateSpaces(ctx, db); err != nil {
			t.Fatal(err)
		}
	}
	var marker string
	var drafts int
	if err := db.Reader().QueryRow("SELECT version,drafts_enabled FROM appview_schema_readiness WHERE singleton=1").Scan(&marker, &drafts); err != nil || marker != "appview-turso-v3" || drafts != 1 {
		t.Fatalf("readiness changed %s %d %v", marker, drafts, err)
	}
	if err := VerifySpacesSchema(ctx, db.Reader()); err != nil {
		t.Fatal(err)
	}
}
func TestSpacesSchemaRejectsAndRollsBackConflictingTable(t *testing.T) {
	db := spacesSchemaFixture(t)
	ctx := context.Background()
	if _, err := db.Writer().Exec("CREATE TABLE appview_space_journal_commits(viewer_did TEXT)"); err != nil {
		t.Fatal(err)
	}
	if err := MigrateSpaces(ctx, db); err == nil {
		t.Fatal("bad shape accepted")
	}
	var count int
	if err := db.Reader().QueryRow("SELECT count(*) FROM sqlite_schema WHERE name='appview_personal_configuration'").Scan(&count); err != nil || count != 0 {
		t.Fatalf("partial migration committed %d %v", count, err)
	}
}
func TestSpacesSchemaFenceLeavesLegacyUsersWorking(t *testing.T) {
	db := spacesSchemaFixture(t)
	ctx := context.Background()
	if err := MigrateSpaces(ctx, db); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Writer().Exec("INSERT INTO read_marks VALUES('did:plc:unfrozen','article','2026-12-05T00:00:00Z')"); err != nil {
		t.Fatalf("old writes blocked %v", err)
	}
	if _, err := db.Writer().Exec("INSERT INTO appview_space_read_state_migration VALUES('did:plc:frozen',0)"); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Writer().Exec("INSERT INTO read_marks VALUES('did:plc:frozen','article','2026-12-05T00:00:00Z')"); err == nil {
		t.Fatal("frozen write accepted")
	}
}
