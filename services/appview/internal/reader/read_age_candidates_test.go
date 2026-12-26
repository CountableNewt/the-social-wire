package reader

import (
	"context"
	"database/sql"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

func optimizedAgeRows(ctx context.Context, db rowsQueryer, scopes []thinstore.PublicationScope) ([][3]string, error) {
	query, args, err := unreadCandidates(ctx, db, testViewer, scopes)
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

func TestUnreadAgeCandidateBranchesPreserveLegacySelection(t *testing.T) {
	db := testReaderDB(t)
	ids := seedItems(t, db)
	ctx := context.Background()
	// Distinct records with identical article metadata must both survive, while
	// repeated/overlapping scopes must not duplicate the same record.
	for _, row := range []struct{ suffix, expires string }{{"-copy", "2099-01-01T00:00:00Z"}, {"-expired", "1900-01-01T00:00:00Z"}} {
		if _, err := db.Writer().Exec(`INSERT INTO content_items(uri,cid,author_did,collection,created_at,indexed_at,publication_site,render_json,expires_at,created_at_us,indexed_at_us)
   SELECT uri||?,cid,author_did,collection,created_at,indexed_at,publication_site,render_json,?,created_at_us,indexed_at_us FROM content_items WHERE uri=?`, row.suffix, row.expires, ids[2]); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.Writer().Exec("UPDATE content_items SET render_json='invalid-json' WHERE uri=?", ids[1]); err != nil {
		t.Fatal(err)
	}
	if err := changeReadMark(ctx, db, testViewer, ids[2], time.Now(), true); err != nil {
		t.Fatal(err)
	}
	if err := changeReadMark(ctx, db, testViewer, ids[1], time.Now(), false); err != nil {
		t.Fatal(err)
	}
	floor := time.Now().Add(-12 * time.Hour)
	if _, err := db.Writer().Exec(`INSERT INTO appview_publication_read_floors(viewer_did,publication_id,read_floor_at,read_floor_uri,generation,updated_at,read_floor_at_us) VALUES(?,?,?,NULL,1,?,?)`, testViewer, testPub, thinstore.CursorTimestamp(floor), thinstore.CursorTimestamp(floor), floor.UnixMicro()); err != nil {
		t.Fatal(err)
	}
	pub := testPub
	single := thinstore.NewPublicationScope(testViewer, pub, testAuthor, &pub, nil, nil, nil, time.Now())
	other := "at://did:plc:author/site.standard.publication/other"
	multi := thinstore.NewPublicationScope(testViewer, "multi", testAuthor, nil, []string{pub, other}, nil, nil, time.Now())
	matched, _, err := readerScopeSnapshot(ctx, db.Reader(), testViewer, []thinstore.PublicationScope{multi})
	if err != nil {
		t.Fatal(err)
	}
	if len(matched) != 1 || len(matched[0].Sites) != 2 {
		t.Fatalf("multi-site aliases did not resolve both stored raw sites: %+v", matched)
	}
	storedSites := map[string]bool{}
	for _, site := range matched[0].Sites {
		storedSites[site] = true
	}
	if !storedSites[pub] || !storedSites[other] {
		t.Fatalf("resolved sites=%v, want publication and its stored alias", matched[0].Sites)
	}
	author := thinstore.NewPublicationScope(testViewer, "author", testAuthor, nil, nil, nil, nil, time.Now())
	missingPub := "at://did:plc:nobody/site.standard.publication/missing"
	missing := thinstore.NewPublicationScope(testViewer, missingPub, "did:plc:nobody", &missingPub, nil, nil, nil, time.Now())
	cases := map[string][]thinstore.PublicationScope{"single": {single}, "multiple-sites": {multi}, "author-wide": {author}, "mixed": {single, multi, author}, "duplicate-scopes": {single, single}, "no-matched-site": {missing}}
	for _, migrated := range []bool{false, true} {
		if migrated {
			if _, err := db.Writer().Exec("UPDATE appview_pds_read_state_authority SET manifest_cid='migrated',projection_ready=1 WHERE viewer_did=?", testViewer); err != nil {
				t.Fatal(err)
			}
		}
		for name, scopes := range cases {
			t.Run(name+map[bool]string{false: "/legacy", true: "/pds"}[migrated], func(t *testing.T) {
				want, err := legacyAgeRows(ctx, db.Reader(), scopes)
				if err != nil {
					t.Fatal(err)
				}
				got, err := optimizedAgeRows(ctx, db.Reader(), scopes)
				if err != nil {
					t.Fatal(err)
				}
				if !reflect.DeepEqual(got, want) {
					t.Fatalf("candidate rows=%v want=%v", got, want)
				}
				recorder := &boundaryQueryRecorder{rowsQueryer: db.Reader()}
				var uris []string
				err = forEachUnreadURI(ctx, recorder, testViewer, scopes, func(uri string) error {
					uris = append(uris, uri)
					return nil
				})
				if err != nil {
					t.Fatal(err)
				}
				if recorder.calls != 2 || strings.Contains(recorder.query, "render_json") || !strings.HasPrefix(recorder.query, "SELECT DISTINCT uri FROM") {
					t.Fatalf("expected scope lookup and one URI-only query, got %d calls: %s", recorder.calls, recorder.query)
				}
				if len(uris) != len(want) {
					t.Fatalf("got %v, want %v", uris, want)
				}
				for i, uri := range uris {
					if uri != want[i][0] {
						t.Fatalf("subject %d = %s, want %s", i, uri, want[i][0])
					}
				}
			})
		}
	}
	if _, err := db.Writer().Exec("UPDATE appview_pds_read_state_authority SET projection_ready=0 WHERE viewer_did=?", testViewer); err != nil {
		t.Fatal(err)
	}
	if err := forEachUnreadURI(ctx, db.Reader(), testViewer, []thinstore.PublicationScope{single}, func(string) error { return nil }); httpx.StatusOf(err) != 503 {
		t.Fatalf("stale PDS projection accepted for mixed Mark All: %v", err)
	}
	if _, _, err := unreadCandidates(ctx, db.Reader(), testViewer, []thinstore.PublicationScope{single}); httpx.StatusOf(err) != 503 {
		t.Fatalf("stale PDS projection accepted: %v", err)
	}
}
