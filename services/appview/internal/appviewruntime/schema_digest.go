package appviewruntime

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"hash"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/scheduling/scheduledata"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

// Bookkeeping tables written only after remote initialization; they are not
// part of the schema the fingerprint describes.
var schemaDigestExclusions = map[string]bool{
	"appview_schema_readiness": true, "appview_schema_digest": true, "scheduler_schema_readiness": true, "grdb_migrations": true,
}

var expectedSchema struct {
	once   sync.Once
	digest string
	err    error
}

// ExpectedSchemaDigest fingerprints the complete schema this binary would
// create: every AppView and scheduling table, index and trigger, the applied
// migration identifiers and the runtime readiness version. CI compares it with
// the fingerprint recorded by the last successful initialization to decide
// whether a release needs a migration. The value is computed once from
// throwaway local databases and never touches a hosted store.
func ExpectedSchemaDigest(ctx context.Context) (string, error) {
	expectedSchema.once.Do(func() { expectedSchema.digest, expectedSchema.err = computeExpectedSchemaDigest(ctx) })
	return expectedSchema.digest, expectedSchema.err
}

func computeExpectedSchemaDigest(ctx context.Context) (string, error) {
	digest := sha256.New()
	fmt.Fprintf(digest, "runtime\x00%s\n", runtimeSchemaVersion)
	appview, err := sqlitedb.OpenMemory()
	if err != nil {
		return "", err
	}
	defer appview.Close()
	if err := initialize(ctx, appview, true); err != nil {
		return "", fmt.Errorf("initialize fingerprint AppView schema: %w", err)
	}
	if err := writeSchemaFingerprint(ctx, digest, "appview", appview.Reader()); err != nil {
		return "", err
	}
	directory, err := os.MkdirTemp("", "social-wire-schema-digest-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(directory)
	var key [32]byte
	if _, err := rand.Read(key[:]); err != nil {
		return "", err
	}
	path := filepath.Join(directory, "scheduling.sqlite")
	store, err := scheduledata.Open(ctx, path, base64.StdEncoding.EncodeToString(key[:]), true)
	if err != nil {
		return "", fmt.Errorf("initialize fingerprint scheduling schema: %w", err)
	}
	if err := store.Close(); err != nil {
		return "", err
	}
	scheduling, err := sqlitedb.Open(path)
	if err != nil {
		return "", err
	}
	defer scheduling.Close()
	if err := writeSchemaFingerprint(ctx, digest, "scheduling", scheduling.Reader()); err != nil {
		return "", err
	}
	return hex.EncodeToString(digest.Sum(nil)), nil
}

func writeSchemaFingerprint(ctx context.Context, digest hash.Hash, store string, db *sql.DB) error {
	rows, err := db.QueryContext(ctx, `SELECT type,name,tbl_name,coalesce(sql,'') FROM sqlite_schema
		WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var kind, name, table, definition string
		if err := rows.Scan(&kind, &name, &table, &definition); err != nil {
			return err
		}
		if schemaDigestExclusions[name] || schemaDigestExclusions[table] {
			continue
		}
		fmt.Fprintf(digest, "%s\x00%s\x00%s\x00%s\x00%s\n", store, kind, name, table, definition)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	var exists int
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM sqlite_schema WHERE type='table' AND name='grdb_migrations'`).Scan(&exists); err != nil || exists == 0 {
		return err
	}
	migrations, err := db.QueryContext(ctx, `SELECT identifier FROM grdb_migrations ORDER BY identifier`)
	if err != nil {
		return err
	}
	defer migrations.Close()
	for migrations.Next() {
		var id string
		if err := migrations.Scan(&id); err != nil {
			return err
		}
		fmt.Fprintf(digest, "%s\x00migration\x00%s\n", store, id)
	}
	return migrations.Err()
}

// recordSchemaDigest stores the fingerprint after a successful remote
// initialization, inside the same write as the readiness marker.
func recordSchemaDigest(ctx context.Context, tx *sql.Tx, digest string, now time.Time) error {
	if _, err := tx.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS appview_schema_digest(
		singleton INTEGER PRIMARY KEY CHECK(singleton=1), digest TEXT NOT NULL, applied_at TEXT NOT NULL)`); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `INSERT OR REPLACE INTO appview_schema_digest(singleton,digest,applied_at) VALUES(1,?,?)`,
		digest, now.UTC().Format(time.RFC3339))
	return err
}

// AppliedSchemaDigest returns the fingerprint of the last successful
// initialization, or "" when this database predates fingerprints.
func AppliedSchemaDigest(ctx context.Context, db *sql.DB) (string, error) {
	var exists int
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM sqlite_schema WHERE type='table' AND name='appview_schema_digest'`).Scan(&exists); err != nil || exists == 0 {
		return "", err
	}
	var digest string
	err := db.QueryRowContext(ctx, `SELECT digest FROM appview_schema_digest WHERE singleton=1`).Scan(&digest)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return digest, err
}

// schemaDigestHandler publishes only the applied fingerprint so release CI can
// skip migrations when nothing changed. It reveals no table names or data.
func schemaDigestHandler(db *sqlitedb.DB) httpx.Handler {
	return func(w http.ResponseWriter, r *http.Request) error {
		w.Header().Set("Cache-Control", "no-store")
		if db == nil {
			return httpx.Status(http.StatusServiceUnavailable)
		}
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		digest, err := AppliedSchemaDigest(ctx, db.Reader())
		if err != nil {
			return httpx.Status(http.StatusServiceUnavailable)
		}
		var applied any
		if digest != "" {
			applied = digest
		}
		return httpx.OK(w, map[string]any{"service": "appview", "digest": applied})
	}
}

// SchemaDigestMain prints the expected fingerprint for CI.
func SchemaDigestMain() {
	digest, err := ExpectedSchemaDigest(context.Background())
	if err != nil {
		fmt.Fprintln(os.Stderr, "schema digest unavailable")
		os.Exit(1)
	}
	fmt.Printf("{\"digest\":%q}\n", digest)
}
