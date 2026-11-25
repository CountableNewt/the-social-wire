package reader

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"
)

// Frozen pre-optimization implementation provides a behavioral and query-count
// baseline for a large scope. It is never called by production handlers.
func prepareBoundariesSequentialBaseline(ctx context.Context, db rowsQueryer, viewer string, requested []thinstore.PublicationScope, now time.Time) ([]readstate.Boundary, error) {
	slices.SortFunc(requested, func(a, b thinstore.PublicationScope) int { return strings.Compare(a.PublicationID, b.PublicationID) })
	result := make([]readstate.Boundary, 0, len(requested))
	for _, scope := range requested {
		if len(scope.ScopeKeys) == 0 && (scope.PublicationAtURI != nil || len(scope.PublicationScopeAtURIs)+len(scope.PublicationSiteURLs) > 0) {
			return nil, migrationError("legacyScopeUnavailable")
		}
		keys, err := json.Marshal(scope.ScopeKeys)
		if err != nil {
			return nil, err
		}
		nowMicros, err := sqlitedb.TimestampMicroseconds(thinstore.CursorTimestamp(now))
		if err != nil {
			return nil, err
		}
		boundary := thinstore.ReadWatermarkBoundary{PublicationID: scope.PublicationID, CreatedAt: now}
		var at, entry string
		err = db.QueryRowContext(ctx, `SELECT uri,created_at FROM content_items
			WHERE author_did=? AND created_at_us<=? AND
				(? OR EXISTS(SELECT 1 FROM json_each(?) WHERE value=publication_site))
			ORDER BY `+thinstore.FeedTimestampSQL("created_at")+` DESC,uri DESC LIMIT 1`,
			scope.AuthorDID, nowMicros, len(scope.ScopeKeys) == 0, string(keys)).Scan(&entry, &at)
		if err == nil {
			boundary.CreatedAt, err = readstate.ParseDate(at)
			boundary.EntryID = &entry
		}
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
		var priorAt string
		var priorEntry *string
		err = db.QueryRowContext(ctx, "SELECT read_floor_at,read_floor_uri FROM appview_publication_read_floors WHERE viewer_did=? AND publication_id=?",
			viewer, scope.PublicationID).Scan(&priorAt, &priorEntry)
		if err == nil {
			date, err := readstate.ParseDate(priorAt)
			if err != nil {
				return nil, err
			}
			prior := thinstore.ReadWatermarkBoundary{PublicationID: scope.PublicationID, CreatedAt: date, EntryID: priorEntry}
			if prior.IsAfter(boundary) {
				boundary = prior
			}
		} else if !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
		result = append(result, readstate.Boundary{
			Scope:     readstate.Scope{PublicationID: scope.PublicationID, AuthorDID: scope.AuthorDID, PublicationSiteKeys: scope.ScopeKeys},
			CreatedAt: thinstore.CursorTimestamp(boundary.CreatedAt), EntryID: boundary.EntryID,
		})
	}
	return result, nil
}

func TestPrepareBoundariesBatchesLargeScope(t *testing.T) {
	db := testReaderDB(t)
	ctx := t.Context()
	now := time.Date(2026, 11, 25, 12, 0, 0, 0, time.UTC)
	var scopes []thinstore.PublicationScope
	err := db.Write(ctx, func(tx *sql.Tx) error {
		stmt, err := tx.Prepare(`INSERT INTO content_items(uri,cid,author_did,collection,created_at,indexed_at,publication_site,render_json,expires_at,created_at_us,indexed_at_us) VALUES(?,'cid',?,'site.standard.document',?,?,?,'{}',?,?,?)`)
		if err != nil {
			return err
		}
		defer stmt.Close()
		for p := 0; p < 100; p++ {
			site := fmt.Sprintf("https://boundary-%03d.example", p)
			scopes = append(scopes, thinstore.PublicationScope{PublicationID: site, AuthorDID: testAuthor, ScopeKeys: []string{site}})
			for i := 0; i < 50; i++ {
				at := now.Add(-time.Hour).Add(time.Duration(i) * time.Second)
				stamp := thinstore.CursorTimestamp(at)
				uri := fmt.Sprintf("at://%s/site.standard.document/%03d-%03d", testAuthor, p, i)
				if _, err := stmt.Exec(uri, testAuthor, stamp, stamp, site, thinstore.CursorTimestamp(now.Add(time.Hour)), at.UnixMicro(), at.UnixMicro()); err != nil {
					return err
				}
			}
		}
		// Existing newer floors must survive preparing a new selection.
		_, err = tx.Exec(`INSERT INTO appview_publication_read_floors(viewer_did,publication_id,read_floor_at,read_floor_uri,generation,updated_at,read_floor_at_us) VALUES(?,?,?,NULL,1,?,?)`, testViewer, scopes[0].PublicationID, thinstore.CursorTimestamp(now.Add(-time.Second)), thinstore.CursorTimestamp(now), now.Add(-time.Second).UnixMicro())
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	// A wildcard author, unmatched site, aliases, and duplicate scopes retain the
	// exact pre-existing behavior and deterministic publication order.
	scopes = append(scopes, thinstore.PublicationScope{PublicationID: "all-sites", AuthorDID: testAuthor},
		thinstore.PublicationScope{PublicationID: "empty", AuthorDID: testAuthor, ScopeKeys: []string{"https://missing.example"}},
		thinstore.PublicationScope{PublicationID: "aliases", AuthorDID: testAuthor, ScopeKeys: []string{scopes[0].PublicationID, scopes[1].PublicationID}}, scopes[2])
	var before, after []readstate.Boundary
	var beforeQueries, afterQueries int
	start := time.Now()
	err = db.Read(ctx, func(tx *sql.Tx) error {
		c := &readerQueryCounter{Tx: tx}
		var e error
		before, e = prepareBoundariesSequentialBaseline(ctx, c, testViewer, slices.Clone(scopes), now)
		beforeQueries = c.count
		return e
	})
	if err != nil {
		t.Fatal(err)
	}
	beforeDuration := time.Since(start)
	start = time.Now()
	err = db.Read(ctx, func(tx *sql.Tx) error {
		c := &readerQueryCounter{Tx: tx}
		var e error
		after, e = prepareBoundaries(ctx, c, testViewer, scopes, now)
		afterQueries = c.count
		return e
	})
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(before, after) {
		t.Fatal("batched boundaries differ from original authority/scope/floor semantics")
	}
	if beforeQueries != len(scopes)*2 || afterQueries != 1 {
		t.Fatalf("queries before=%d after=%d", beforeQueries, afterQueries)
	}
	t.Logf("5000 entries, %d scopes: sequential %d queries %s; batched %d query %s", len(scopes), beforeQueries, beforeDuration, afterQueries, time.Since(start))
}

func TestPrepareBoundariesRejectsUnavailableLegacyScopeBeforeQuery(t *testing.T) {
	db := testReaderDB(t)
	pub := "at://did:plc:author/site.standard.publication/pub"
	err := db.Read(t.Context(), func(tx *sql.Tx) error {
		c := &readerQueryCounter{Tx: tx}
		_, err := prepareBoundaries(t.Context(), c, testViewer, []thinstore.PublicationScope{{PublicationID: pub, AuthorDID: testAuthor, PublicationAtURI: &pub}}, time.Now())
		if err == nil || c.count != 0 {
			t.Fatalf("invalid scope err=%v queries=%d", err, c.count)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestPrepareBoundariesPreservesFutureExpiryAndNanosecondOrdering(t *testing.T) {
	db := testReaderDB(t)
	now := time.Date(2026, 11, 25, 12, 0, 0, 0, time.UTC)
	type item struct {
		id, site, at string
		expired      bool
	}
	items := []item{
		{"older", "future", now.Add(-time.Minute).Format(time.RFC3339Nano), false},
		{"future", "future", now.Add(time.Second).Format(time.RFC3339Nano), false},
		// Expiry was never part of boundary selection: a retained indexed item still
		// establishes a floor, even if serving queries omit it.
		{"expired", "expired", now.Add(-time.Second).Format(time.RFC3339Nano), true},
		{"z-earlier", "nanos", "2026-11-25T06:59:59.123456100-05:00", false},
		{"a-later", "nanos", "2026-11-25T11:59:59.123456900Z", false},
	}
	for _, item := range items {
		at, err := time.Parse(time.RFC3339Nano, item.at)
		if err != nil {
			t.Fatal(err)
		}
		expires := now.Add(time.Hour)
		if item.expired {
			expires = now.Add(-time.Hour)
		}
		_, err = db.Writer().Exec(`INSERT INTO content_items(uri,cid,author_did,collection,created_at,indexed_at,publication_site,render_json,expires_at,created_at_us,indexed_at_us) VALUES(?,'cid',?,'site.standard.document',?,?,?,'{}',?,?,?)`, item.id, testAuthor, item.at, item.at, item.site, thinstore.CursorTimestamp(expires), at.UnixMicro(), at.UnixMicro())
		if err != nil {
			t.Fatal(err)
		}
	}
	requested := []thinstore.PublicationScope{}
	for _, site := range []string{"future", "expired", "nanos"} {
		requested = append(requested, thinstore.PublicationScope{PublicationID: site, AuthorDID: testAuthor, ScopeKeys: []string{site}})
	}
	err := db.Read(t.Context(), func(tx *sql.Tx) error {
		before, err := prepareBoundariesSequentialBaseline(t.Context(), tx, testViewer, slices.Clone(requested), now)
		if err != nil {
			return err
		}
		after, err := prepareBoundaries(t.Context(), tx, testViewer, requested, now)
		if err != nil {
			return err
		}
		if !reflect.DeepEqual(before, after) {
			t.Fatal("temporal boundary semantics changed")
		}
		expected := map[string]string{"future": "older", "expired": "expired", "nanos": "a-later"}
		for _, boundary := range after {
			if boundary.EntryID == nil || *boundary.EntryID != expected[boundary.Scope.PublicationID] {
				t.Fatalf("unexpected boundary: %+v", boundary)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

type boundaryQueryRecorder struct {
	rowsQueryer
	query string
	args  []any
	calls int
}

func (q *boundaryQueryRecorder) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	q.query, q.args = query, args
	q.calls++
	return q.rowsQueryer.QueryContext(ctx, query, args...)
}

func TestPrepareBoundariesSeeksSingleSiteWithReadHistory(t *testing.T) {
	db := testReaderDB(t)
	ctx := t.Context()
	now := time.Date(2026, 11, 25, 12, 0, 0, 0, time.UTC)
	var requested []thinstore.PublicationScope
	err := db.Write(ctx, func(tx *sql.Tx) error {
		content, err := tx.Prepare(`INSERT INTO content_items(uri,cid,author_did,collection,created_at,indexed_at,publication_site,render_json,expires_at,created_at_us,indexed_at_us) VALUES(?,'cid',?,'site.standard.document',?,?,?,'{}',?,?,?)`)
		if err != nil {
			return err
		}
		defer content.Close()
		mark, err := tx.Prepare("INSERT INTO read_marks(viewer_did,subject_uri,created_at) VALUES(?,?,?)")
		if err != nil {
			return err
		}
		defer mark.Close()
		for p := 0; p < 100; p++ {
			site := fmt.Sprintf("https://boundary-history-%03d.example", p)
			requested = append(requested, thinstore.PublicationScope{PublicationID: site, AuthorDID: testAuthor, ScopeKeys: []string{site}})
			// Staggered publication activity makes an author-wide ordered scan walk
			// thousands of other feeds' newer rows before finding a dormant feed.
			newest := now.Add(-time.Hour - time.Duration(p)*12*time.Hour)
			for i := 0; i < 550; i++ {
				at := newest.Add(-time.Duration(i) * 6 * time.Hour)
				uri := fmt.Sprintf("at://%s/site.standard.document/history-%03d-%04d", testAuthor, p, i)
				stamp := thinstore.CursorTimestamp(at)
				if _, err := content.Exec(uri, testAuthor, stamp, stamp, site, thinstore.CursorTimestamp(now.Add(time.Hour)), at.UnixMicro(), at.UnixMicro()); err != nil {
					return err
				}
				if i >= 50 {
					if _, err := mark.Exec(testViewer, uri, stamp); err != nil {
						return err
					}
				}
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	var before, after []readstate.Boundary
	var beforeQueries int
	start := time.Now()
	err = db.Read(ctx, func(tx *sql.Tx) error {
		counter := &readerQueryCounter{Tx: tx}
		var err error
		before, err = prepareBoundariesSequentialBaseline(ctx, counter, testViewer, slices.Clone(requested), now)
		beforeQueries = counter.count
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	beforeElapsed := time.Since(start)
	var recorded *boundaryQueryRecorder
	start = time.Now()
	err = db.Read(ctx, func(tx *sql.Tx) error {
		recorded = &boundaryQueryRecorder{rowsQueryer: tx}
		var err error
		after, err = prepareBoundaries(ctx, recorded, testViewer, requested, now)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	elapsed := time.Since(start)
	if !reflect.DeepEqual(before, after) {
		t.Fatal("indexed single-site boundaries differ from the frozen authority/floor oracle")
	}
	if beforeQueries != 200 || recorded.calls != 1 {
		t.Fatalf("before=%d queries after=%d, want200 and1", beforeQueries, recorded.calls)
	}
	rows, err := db.Reader().QueryContext(ctx, "EXPLAIN QUERY PLAN "+recorded.query, recorded.args...)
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
		if strings.Contains(detail, "SEARCH c USING INDEX idx_content_items_author_site_timestamp_uri (author_did=? AND publication_site=?)") {
			siteSeek = true
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if !siteSeek {
		t.Fatal("single-key boundary selection no longer seeks the author/site index")
	}
	t.Logf("5000 unread +50000 historical,100 staggered publications: sequential%d queries %s; indexed%d query %s", beforeQueries, beforeElapsed, recorded.calls, elapsed)
}
