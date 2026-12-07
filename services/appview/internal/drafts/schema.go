package drafts

import (
	"context"
	"database/sql"
	_ "embed"
	"fmt"
	"strings"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

//go:embed schema.sql
var schema string

//go:embed article_space_schema.sql
var articleSpaceSchema string

type articleSpaceQuerier interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

// VerifyArticleSpaceSchema checks the actual fence definitions. A same-named
// trigger with a different owner predicate must not pass release readiness.
func VerifyArticleSpaceSchema(ctx context.Context, db articleSpaceQuerier) error {
	for _, ddl := range strings.Split(strings.TrimSpace(articleSpaceSchema), "\n\n") {
		canonical := strings.TrimSuffix(strings.Replace(ddl, " IF NOT EXISTS", "", 1), ";")
		fields := strings.Fields(canonical)
		name, _, _ := strings.Cut(fields[2], "(")
		var actual string
		if err := db.QueryRowContext(ctx, "SELECT sql FROM sqlite_schema WHERE name=?", name).Scan(&actual); err != nil {
			return err
		}
		if strings.Join(strings.Fields(actual), " ") != strings.Join(fields, " ") {
			return fmt.Errorf("incorrect article Space schema: %s", name)
		}
	}
	return nil
}

func installArticleSpaceSchema(ctx context.Context, tx *sql.Tx) error {
	for _, ddl := range strings.Split(strings.TrimSpace(articleSpaceSchema), "\n\n") {
		if _, err := tx.ExecContext(ctx, ddl); err != nil {
			return err
		}
	}
	return VerifyArticleSpaceSchema(ctx, tx)
}

func MigrateArticleSpaceSchema(ctx context.Context, db *sqlitedb.DB) error {
	return db.Write(ctx, func(tx *sql.Tx) error { return installArticleSpaceSchema(ctx, tx) })
}

// Migrate initializes the schema shared with the Swift standalone runtime.
func Migrate(ctx context.Context, db *sqlitedb.DB) error {
	return db.Write(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, schema); err != nil {
			return err
		}
		return installArticleSpaceSchema(ctx, tx)
	})
}
