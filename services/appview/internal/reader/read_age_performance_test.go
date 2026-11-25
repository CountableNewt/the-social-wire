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

func readAgePerformanceFixture(t testing.TB) (*sqlitedb.DB, []thinstore.PublicationScope, time.Time) {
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
	zone, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Fatal(err)
	}
	today := time.Date(2026, 11, 3, 0, 0, 0, 0, zone)
	var requested []thinstore.PublicationScope
	for p := 0; p < 100; p++ {
		site := fmt.Sprintf("https://age-feed-%03d.example", p)
		requested = append(requested, thinstore.NewPublicationScope(testViewer, site, testAuthor, nil, nil, []string{site}, nil, time.Now()))
	}
	err = db.Write(ctx, func(tx *sql.Tx) error {
		stmt, err := tx.Prepare(`INSERT INTO content_items(uri,cid,author_did,collection,created_at,indexed_at,publication_site,render_json,expires_at,created_at_us,indexed_at_us) VALUES(?,'cid',?,'site.standard.document',?,?,?,?,?,?,?)`)
		if err != nil {
			return err
		}
		defer stmt.Close()
		expires := thinstore.CursorTimestamp(time.Now().Add(time.Hour))
		for p, scope := range requested {
			for i := 0; i < 50; i++ {
				at := today.Add(-time.Duration(1+(p*50+i)%220) * time.Hour).Add(time.Duration(i) * time.Microsecond)
				render := map[string]string{"title": "Age fixture"}
				switch i % 4 {
				case 0:
					render["publishedAt"] = at.Add(-3 * time.Hour).In(time.FixedZone("", 19800)).Format(time.RFC3339Nano)
				case 1:
					render["publishedAt"] = at.Add(-26 * time.Hour).UTC().Format(time.RFC3339Nano)
				case 2:
					render["publishedAt"] = "not a date"
				}
				raw, _ := json.Marshal(render)
				stamp := thinstore.CursorTimestamp(at)
				uri := fmt.Sprintf("at://%s/site.standard.document/age-%03d-%03d", testAuthor, p, i)
				if _, err := stmt.Exec(uri, testAuthor, stamp, stamp, scope.PublicationID, string(raw), expires, at.UnixMicro(), at.UnixMicro()); err != nil {
					return err
				}
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return db, requested, today
}

// Preserve the pre-optimization candidate query as an independent selection
// oracle: every unread record, including duplicate article records, is retained.
func legacyAgeCandidateQuery(ctx context.Context, db rowsQueryer, viewer string, scopes []thinstore.PublicationScope) (string, []any, error) {
	migrated, err := readAuthority(ctx, db, viewer)
	if err != nil {
		return "", nil, err
	}
	scopeJSON, err := matches(ctx, db, scopes)
	if err != nil {
		return "", nil, err
	}
	query := `SELECT DISTINCT uri,created_at,published_at FROM (SELECT ci.uri,ci.created_at, CASE WHEN json_valid(ci.render_json) THEN json_extract(ci.render_json,'$.publishedAt') END AS published_at, ` + readExpression + " AS is_read" + strings.Replace(readerJoins, "FROM scopes", "FROM "+readerScopeRows, 1) + ") candidates WHERE is_read=0"
	return query, []any{migrated, string(scopeJSON), viewer, viewer, viewer, thinstore.CursorTimestamp(time.Now())}, nil
}

func legacyAgeRows(ctx context.Context, db rowsQueryer, scopes []thinstore.PublicationScope) ([][3]string, error) {
	query, args, err := legacyAgeCandidateQuery(ctx, db, testViewer, scopes)
	if err != nil {
		return nil, err
	}
	rows, err := db.QueryContext(ctx, query+" ORDER BY "+thinstore.FeedTimestampSQL("created_at")+" DESC,uri DESC", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var result [][3]string
	for rows.Next() {
		var uri, at string
		var published sql.NullString
		if err := rows.Scan(&uri, &at, &published); err != nil {
			return nil, err
		}
		result = append(result, [3]string{uri, at, published.String})
	}
	return result, rows.Err()
}

func TestReadAgeMenu5000MatchesLegacyBucketing(t *testing.T) {
	db, scopes, today := readAgePerformanceFixture(t)
	ctx := context.Background()
	var want [8]int
	legacy, err := legacyAgeRows(ctx, db.Reader(), scopes)
	if err != nil {
		t.Fatal(err)
	}
	if len(legacy) != 5000 {
		t.Fatalf("legacy unread=%d", len(legacy))
	}
	for _, row := range legacy {
		at, err := time.Parse(time.RFC3339Nano, row[2])
		if err != nil {
			at, err = time.Parse(time.RFC3339Nano, row[1])
		}
		if err != nil {
			continue
		}
		for days := 7; days >= 1; days-- {
			if at.Before(today.AddDate(0, 0, -(days - 1))) {
				want[days]++
				break
			}
		}
	}
	err = db.Read(ctx, func(tx *sql.Tx) error {
		counter := &readerQueryCounter{Tx: tx}
		got, err := unreadAgeHistogram(ctx, counter, testViewer, scopes, today)
		if err != nil {
			return err
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("histogram=%v want=%v", got, want)
		}
		if counter.count != 2 {
			t.Fatalf("menu data queries=%d want2", counter.count)
		}
		t.Logf("5000 unread,100 publications,shared RSS author: queries=%d", counter.count)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func BenchmarkReadAgeMenu5000(b *testing.B) {
	db, scopes, today := readAgePerformanceFixture(b)
	ctx := context.Background()
	queries := 0
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		err := db.Read(ctx, func(tx *sql.Tx) error {
			counter := &readerQueryCounter{Tx: tx}
			_, err := unreadAgeHistogram(ctx, counter, testViewer, scopes, today)
			queries = counter.count
			return err
		})
		if err != nil {
			b.Fatal(err)
		}
	}
	b.ReportMetric(float64(queries), "queries/op")
}

func TestReadAgeQueryPlan5000(t *testing.T) {
	db, scopes, _ := readAgePerformanceFixture(t)
	query, args, err := unreadCandidates(context.Background(), db.Reader(), testViewer, scopes)
	if err != nil {
		t.Fatal(err)
	}
	rows, err := db.Reader().Query("EXPLAIN QUERY PLAN "+query, args...)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	siteSeek := false
	for rows.Next() {
		var id, parent, unused int
		var detail string
		if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
			t.Fatal(err)
		}
		t.Log(detail)
		if strings.Contains(detail, "SEARCH ci USING INDEX idx_content_items_author_site_timestamp_uri (author_did=? AND publication_site=?)") {
			siteSeek = true
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if !siteSeek {
		t.Fatal("single-site publications no longer seek the author/site index")
	}
}
