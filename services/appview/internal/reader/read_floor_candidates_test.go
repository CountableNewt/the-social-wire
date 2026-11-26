package reader

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/publications"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

func legacyNewestFloorsQuery() string {
	return `WITH s AS (SELECT json_extract(value,'$.pub') AS pub,
		json_extract(value,'$.author') AS author,json_extract(value,'$.sites') AS sites FROM json_each(?))
		SELECT s.pub,ci.uri,ci.created_at FROM s JOIN content_items ci ON ci.uri=(
		SELECT c.uri FROM content_items c WHERE c.author_did=s.author
		AND (s.sites IS NULL OR c.publication_site IN (SELECT value FROM json_each(s.sites))) AND c.expires_at>?
		ORDER BY ` + thinstore.FeedTimestampSQL("c.created_at") + ` DESC,c.uri DESC LIMIT 1)`
}

func sharedRSSFloorsFixture(t testing.TB) (*sqlitedb.DB, []byte, string) {
	t.Helper()
	db, err := sqlitedb.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	ctx := context.Background()
	for _, migrate := range []func(context.Context, *sqlitedb.DB) error{thinstore.Migrate, publications.Migrate, Migrate} {
		if err := migrate(ctx, db); err != nil {
			t.Fatal(err)
		}
	}
	now := time.Date(2026, 11, 26, 1, 0, 0, 0, time.UTC)
	site := func(p int) string { return fmt.Sprintf("https://rss-%03d.example", p) }
	err = db.Write(ctx, func(tx *sql.Tx) error {
		stmt, err := tx.Prepare(`INSERT INTO content_items
			(uri,cid,author_did,collection,created_at,indexed_at,publication_site,render_json,expires_at,created_at_us,indexed_at_us)
			VALUES(?,'cid',?,'site.standard.document',?,?,?,'{}',?,?,?)`)
		if err != nil {
			return err
		}
		defer stmt.Close()
		for p := 0; p < 144; p++ {
			for i := 0; i < 80; i++ {
				at := now.Add(-24*time.Hour + time.Duration(i)*time.Minute)
				if p < 120 {
					// Unrelated feeds have newer entries: an author-wide scan must
					// pass their history before finding each requested publication.
					at = at.Add(3 * time.Hour)
				}
				raw := thinstore.CursorTimestamp(at)
				if i == 79 {
					raw = at.In(time.FixedZone("", 19800)).Format(time.RFC3339Nano)
				}
				expires := now.Add(time.Hour)
				if p%7 == 0 && i == 79 {
					expires = now // Strict expiry boundary must remain excluded.
				}
				uri := fmt.Sprintf("at://%s/site.standard.document/%03d-%03d", testAuthor, p, i)
				if _, err := stmt.Exec(uri, testAuthor, raw, raw, site(p), thinstore.CursorTimestamp(expires), at.UnixMicro(), at.UnixMicro()); err != nil {
					return err
				}
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	var floors []scopeFloor
	for p := 120; p < 148; p++ {
		floors = append(floors, scopeFloor{PublicationID: site(p), AuthorDID: testAuthor, Sites: []string{site(p)}})
	}
	floors = append(floors,
		scopeFloor{PublicationID: "all-sites", AuthorDID: testAuthor},
		scopeFloor{PublicationID: "multiple-sites", AuthorDID: testAuthor, Sites: []string{site(120), site(121)}},
		scopeFloor{PublicationID: "empty-sites", AuthorDID: testAuthor, Sites: []string{}},
	)
	payload, err := json.Marshal(floors)
	if err != nil {
		t.Fatal(err)
	}
	return db, payload, thinstore.CursorTimestamp(now)
}

func newestFloorRows(ctx context.Context, db rowsQueryer, query string, args ...any) (map[string][2]string, error) {
	rows, err := db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := map[string][2]string{}
	for rows.Next() {
		var pub, uri, at string
		if err := rows.Scan(&pub, &uri, &at); err != nil {
			return nil, err
		}
		result[pub] = [2]string{uri, at}
	}
	return result, rows.Err()
}

func TestNewestFloorsSeekSharedRSSSiteAndPreserveSelection(t *testing.T) {
	db, payload, now := sharedRSSFloorsFixture(t)
	before, err := newestFloorRows(t.Context(), db.Reader(), legacyNewestFloorsQuery(), string(payload), now)
	if err != nil {
		t.Fatal(err)
	}
	after, err := newestFloorRows(t.Context(), db.Reader(), newestScopeFloorsQuery(), string(payload), now, now)
	if err != nil || !reflect.DeepEqual(before, after) {
		t.Fatalf("floor identity/expiry/order changed: %v", err)
	}
	if len(after) != 26 {
		t.Fatalf("expected 24 requested feeds, author-wide and multi-site selections; got %d", len(after))
	}
	rows, err := db.Reader().QueryContext(t.Context(), "EXPLAIN QUERY PLAN "+newestScopeFloorsQuery(), string(payload), now, now)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var details []string
	for rows.Next() {
		var id, parent, unused int
		var detail string
		if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
			t.Fatal(err)
		}
		details = append(details, detail)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	plan := strings.Join(details, "\n")
	if !strings.Contains(plan, "idx_content_items_author_site_timestamp_uri (author_did=? AND publication_site=?)") || strings.Contains(plan, "USE TEMP B-TREE FOR ORDER BY") {
		t.Fatalf("single-site floors lost their ordered author/site seek: %s", plan)
	}
}

func BenchmarkNewestFloorsSharedRSS(b *testing.B) {
	db, payload, now := sharedRSSFloorsFixture(b)
	for _, candidate := range []struct {
		name, query string
		args        []any
	}{
		{"previous", legacyNewestFloorsQuery(), []any{string(payload), now}},
		{"indexed", newestScopeFloorsQuery(), []any{string(payload), now, now}},
	} {
		b.Run(candidate.name, func(b *testing.B) {
			for b.Loop() {
				if _, err := newestFloorRows(context.Background(), db.Reader(), candidate.query, candidate.args...); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}
