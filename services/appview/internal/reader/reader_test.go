package reader

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/publications"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

const (
	testViewer = "did:plc:viewer"
	testAuthor = "did:plc:author"
	testPub    = "at://did:plc:author/site.standard.publication/news"
)

func testReaderDB(t *testing.T) *sqlitedb.DB {
	t.Helper()
	db, err := sqlitedb.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	for _, migrate := range []func(context.Context, *sqlitedb.DB) error{thinstore.Migrate, publications.Migrate, Migrate, Migrate} {
		if err := migrate(context.Background(), db); err != nil {
			t.Fatal(err)
		}
	}
	return db
}

func seedItems(t *testing.T, db *sqlitedb.DB) []string {
	t.Helper()
	ids := []string{}
	created := time.Now().Add(-48 * time.Hour).UTC().Truncate(time.Second)
	for i := range 3 {
		id := fmt.Sprintf("at://%s/site.standard.document/%d", testAuthor, i)
		ids = append(ids, id)
		date := thinstore.CursorTimestamp(created.Add(time.Duration(i) * time.Second))
		render, _ := json.Marshal(map[string]string{
			"title": fmt.Sprintf("Article %d", i), "publishedAt": date, "summary": "Summary", "contentHtml": "<p>Body</p>",
		})
		site := testPub
		if i == 0 {
			site = "at://did:plc:author/site.standard.publication/other"
		}
		_, err := db.Writer().Exec(`INSERT INTO content_items
			(uri,cid,author_did,collection,created_at,indexed_at,publication_site,render_json,expires_at,created_at_us,indexed_at_us)
			VALUES(?, 'cid', ?, 'site.standard.document', ?, ?, ?, ?, ?, ?, ?)`, id, testAuthor, date, date, site, string(render),
			thinstore.CursorTimestamp(time.Now().Add(time.Hour)), sqlitedb.TimeMicroseconds(created.Add(time.Duration(i)*time.Second)), sqlitedb.TimeMicroseconds(created.Add(time.Duration(i)*time.Second)))
		if err != nil {
			t.Fatal(err)
		}
	}
	return ids
}

func TestReaderRoutesScopePaginationAndReadMarks(t *testing.T) {
	db := testReaderDB(t)
	ids := seedItems(t, db)
	router := httpx.NewRouter()
	Register(router.Group(), db, publications.New(db, nil), nil, Options{})
	request := func(method, path, body string, wantStatus int) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r = r.WithContext(reqctx.WithAuth(r.Context(), &reqctx.Auth{DID: testViewer}))
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		if w.Code != wantStatus {
			t.Fatalf("%s %s: got %d %s, want %d", method, path, w.Code, w.Body.String(), wantStatus)
		}
		return w
	}
	path := "/xrpc/app.thesocialwire.appview.listEntries?authorDid=" + testAuthor + "&publicationAtUri=" + testPub + "&limit=1"
	w := request(http.MethodGet, path, "", http.StatusOK)
	var page thinstore.EntryListResponse
	if err := json.Unmarshal(w.Body.Bytes(), &page); err != nil {
		t.Fatal(err)
	}
	if len(page.Entries) != 1 || page.Entries[0].EntryID != ids[2] || page.Cursor == nil {
		t.Fatalf("first page: %+v", page)
	}
	w = request(http.MethodGet, path+"&cursor="+*page.Cursor, "", http.StatusOK)
	page = thinstore.EntryListResponse{}
	if err := json.Unmarshal(w.Body.Bytes(), &page); err != nil {
		t.Fatal(err)
	}
	if len(page.Entries) != 1 || page.Entries[0].EntryID != ids[1] || page.Cursor != nil {
		t.Fatalf("second page: %+v", page)
	}
	payload := fmt.Sprintf(`{"subjectUri":%q}`, ids[2])
	for range 2 {
		w = request(http.MethodPost, "/xrpc/app.thesocialwire.appview.putReadMark", payload, http.StatusOK)
		if w.Body.String() != "{}" {
			t.Fatalf("expected empty object, got %s", w.Body.String())
		}
	}
	var revision int
	if err := db.Reader().QueryRow("SELECT legacy_revision FROM appview_pds_read_state_authority WHERE viewer_did=?", testViewer).Scan(&revision); err != nil || revision != 1 {
		t.Fatalf("idempotent retry advanced revision: revision=%d err=%v", revision, err)
	}
	w = request(http.MethodGet, "/v1/appview/entry?entryId="+ids[2], "", http.StatusOK)
	if !strings.Contains(w.Body.String(), `"isRead":true`) || !strings.Contains(w.Body.String(), `"contentHtml":"<p>Body</p>"`) {
		t.Fatalf("detail response: %s", w.Body.String())
	}
	w = request(http.MethodGet, "/v1/appview/unread-counts?authorDid="+testAuthor+"&publicationAtUri="+testPub, "", http.StatusOK)
	if !strings.Contains(w.Body.String(), fmt.Sprintf("%q:1", testPub)) {
		t.Fatalf("unread response: %s", w.Body.String())
	}
	request(http.MethodDelete, "/v1/appview/read-marks", payload, http.StatusOK)
	w = request(http.MethodGet, "/v1/appview/entry?entryId="+ids[2], "", http.StatusOK)
	if !strings.Contains(w.Body.String(), `"isRead":false`) {
		t.Fatalf("detail response: %s", w.Body.String())
	}
}

func TestMarkAllUsesNewestScopedBoundaryAndFencesMigratedViewers(t *testing.T) {
	db := testReaderDB(t)
	ids := seedItems(t, db)
	pub := testPub
	ctx := context.Background()
	scope := thinstore.NewPublicationScope(testViewer, pub, testAuthor, &pub, nil, nil, nil, time.Now())
	result, err := markAll(ctx, db, testViewer, []thinstore.PublicationScope{scope})
	if err != nil {
		t.Fatal(err)
	}
	if result.Marked != 2 || result.UnreadCounts[pub] != 0 || len(result.Boundaries) != 1 ||
		result.Boundaries[0].EntryID == nil || *result.Boundaries[0].EntryID != ids[2] {
		t.Fatalf("mark all response: %+v", result)
	}
	if _, err := db.Writer().Exec("UPDATE appview_pds_read_state_authority SET manifest_cid='migrated' WHERE viewer_did=?", testViewer); err != nil {
		t.Fatal(err)
	}
	err = changeReadMark(ctx, db, testViewer, ids[1], time.Now(), true)
	if httpx.StatusOf(err) != http.StatusConflict {
		t.Fatalf("legacy writer accepted or misclassified: %v", err)
	}
	err = db.Write(ctx, func(tx *sql.Tx) error {
		_, err := tx.Exec("INSERT INTO read_marks(viewer_did,subject_uri,created_at) VALUES(?,?,?)", testViewer, ids[1], thinstore.CursorTimestamp(time.Now()))
		return err
	})
	if err == nil || !strings.Contains(err.Error(), "PDSReadStateAlreadyMigrated") {
		t.Fatalf("SQLite fence missing: %v", err)
	}
}

func TestMarkAllBatchesFloorsAcrossManyPublications(t *testing.T) {
	db := testReaderDB(t)
	ctx := context.Background()
	created := time.Now().Add(-48 * time.Hour).UTC().Truncate(time.Second)
	expires := thinstore.CursorTimestamp(time.Now().Add(time.Hour))
	var scopes []thinstore.PublicationScope
	newest := map[string]string{}
	for p := range 40 {
		author := fmt.Sprintf("did:plc:author%02d", p)
		pub := fmt.Sprintf("at://%s/site.standard.publication/news", author)
		scopes = append(scopes, thinstore.NewPublicationScope(testViewer, pub, author, &pub, nil, nil, nil, time.Now()))
		for i := range 3 {
			at := created.Add(time.Duration(p*10+i) * time.Second)
			id := fmt.Sprintf("at://%s/site.standard.document/%d", author, i)
			newest[pub] = id
			if _, err := db.Writer().Exec(`INSERT INTO content_items
				(uri,cid,author_did,collection,created_at,indexed_at,publication_site,render_json,expires_at,created_at_us,indexed_at_us)
				VALUES(?,'cid',?,'site.standard.document',?,?,?,'{}',?,?,?)`, id, author, thinstore.CursorTimestamp(at), thinstore.CursorTimestamp(at),
				pub, expires, sqlitedb.TimeMicroseconds(at), sqlitedb.TimeMicroseconds(at)); err != nil {
				t.Fatal(err)
			}
		}
	}
	empty := "at://did:plc:nobody/site.standard.publication/empty"
	scopes = append(scopes, thinstore.NewPublicationScope(testViewer, empty, "did:plc:nobody", &empty, nil, nil, nil, time.Now()))
	// A newer stored floor wins over the computed newest entry.
	kept := scopes[0].PublicationID
	future := time.Now().Add(time.Hour).UTC().Truncate(time.Microsecond)
	if _, err := db.Writer().Exec(`INSERT INTO appview_publication_read_floors
		(viewer_did,publication_id,read_floor_at,read_floor_uri,generation,updated_at,read_floor_at_us) VALUES(?,?,?,NULL,1,?,?)`,
		testViewer, kept, thinstore.CursorTimestamp(future), thinstore.CursorTimestamp(future), sqlitedb.TimeMicroseconds(future)); err != nil {
		t.Fatal(err)
	}
	// An older unread override inside the floor is cleared.
	if err := changeReadMark(ctx, db, testViewer, "at://did:plc:author05/site.standard.document/1", time.Now().Add(-time.Minute), false); err != nil {
		t.Fatal(err)
	}
	result, err := markAll(ctx, db, testViewer, scopes)
	if err != nil {
		t.Fatal(err)
	}
	if result.Marked != 117 || len(result.Boundaries) != len(scopes) {
		t.Fatalf("marked=%d boundaries=%d", result.Marked, len(result.Boundaries))
	}
	for _, boundary := range result.Boundaries {
		switch boundary.PublicationID {
		case kept:
			if boundary.EntryID != nil || !boundary.CreatedAt.Equal(future) {
				t.Fatalf("newer floor replaced: %+v", boundary)
			}
		case empty:
			if boundary.EntryID != nil {
				t.Fatalf("empty scope got entry: %+v", boundary)
			}
		default:
			if boundary.EntryID == nil || *boundary.EntryID != newest[boundary.PublicationID] {
				t.Fatalf("boundary for %s: %+v", boundary.PublicationID, boundary)
			}
		}
		if result.UnreadCounts[boundary.PublicationID] != 0 {
			t.Fatalf("unread remains for %s: %d", boundary.PublicationID, result.UnreadCounts[boundary.PublicationID])
		}
	}
	var overrides int
	if err := db.Reader().QueryRow("SELECT COUNT(*) FROM appview_unread_overrides WHERE viewer_did=?", testViewer).Scan(&overrides); err != nil || overrides != 0 {
		t.Fatalf("overrides=%d err=%v", overrides, err)
	}
}

func TestUnreadAgeHistogramMatchesGoBucketing(t *testing.T) {
	db := testReaderDB(t)
	ctx := context.Background()
	zone, err := time.LoadLocation("America/Chicago")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().In(zone)
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, zone)
	pub := testPub
	expires := thinstore.CursorTimestamp(time.Now().Add(time.Hour))
	for i := range 40 {
		created := time.Now().Add(-time.Duration(i*5) * time.Hour).UTC()
		render := map[string]string{}
		switch i % 4 {
		case 0:
			render["publishedAt"] = created.Add(-3 * time.Hour).In(time.FixedZone("", 5*3600+1800)).Format(time.RFC3339Nano)
		case 1:
			render["publishedAt"] = created.Add(-26 * time.Hour).Format(time.RFC3339)
		case 2:
			render["publishedAt"] = "not a date"
		}
		raw, _ := json.Marshal(render)
		id := fmt.Sprintf("at://%s/site.standard.document/h%02d", testAuthor, i)
		if _, err := db.Writer().Exec(`INSERT INTO content_items
			(uri,cid,author_did,collection,created_at,indexed_at,publication_site,render_json,expires_at,created_at_us,indexed_at_us)
			VALUES(?,'cid',?,'site.standard.document',?,?,?,?,?,?,?)`, id, testAuthor, thinstore.CursorTimestamp(created), thinstore.CursorTimestamp(created),
			pub, string(raw), expires, sqlitedb.TimeMicroseconds(created), sqlitedb.TimeMicroseconds(created)); err != nil {
			t.Fatal(err)
		}
	}
	scopes := []thinstore.PublicationScope{thinstore.NewPublicationScope(testViewer, pub, testAuthor, &pub, nil, nil, nil, time.Now())}
	var want [8]int
	if err := forEachUnread(ctx, db.Reader(), testViewer, scopes, func(_ string, date time.Time) error {
		for days := 7; days >= 1; days-- {
			if date.Before(today.AddDate(0, 0, -(days - 1))) {
				want[days]++
				break
			}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	got, err := unreadAgeHistogram(ctx, db.Reader(), testViewer, scopes, today)
	if err != nil {
		t.Fatal(err)
	}
	if got != want || got == [8]int{} {
		t.Fatalf("histogram %v, want %v", got, want)
	}
}

func TestReadAgeCalendarCutoffsAcrossDST(t *testing.T) {
	zone, err := time.LoadLocation("America/Chicago")
	if err != nil {
		t.Fatal(err)
	}
	today := time.Date(2026, 3, 10, 0, 0, 0, 0, zone)
	var histogram [8]int
	histogram[1], histogram[3] = 2, 4
	result := ageOptions(today, histogram)
	if result.ReferenceDay != "2026-03-10T05:00:00.000Z" || len(result.Options) != 2 ||
		result.Options[0].Count != 6 || result.Options[1].Count != 4 || result.Options[1].Before != "2026-03-08T06:00:00.000Z" {
		t.Fatalf("unexpected read-age options: %+v", result)
	}
}
