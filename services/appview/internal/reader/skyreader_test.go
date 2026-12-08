package reader

import (
	"context"
	"encoding/base64"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/ingest"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/personalspace"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/publications"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

func TestGetFeedSkipsPrivateSubscriptionsForFreshNonRSSPublications(t *testing.T) {
	db := testReaderDB(t)
	seedFeedSnapshot(t, db)
	router := httpx.NewRouter()
	Register(router.Group(), db, publications.New(db, nil), nil, Options{})
	for _, tc := range []struct {
		id           string
		age          time.Duration
		wantListings int
		wantStatus   int
		owner        string
	}{
		{testPub, 0, 0, http.StatusOK, testViewer},
		{testAuthor, 0, 0, http.StatusOK, testViewer},
		{"at://did:plc:author/site.standard.publication/stale", 6 * time.Minute, 2, http.StatusOK, testViewer},
		{"rss:aHR0cHM6Ly9leGFtcGxlLmNvbS9mZWVk", 0, 2, http.StatusOK, testViewer},
		{"at://did:plc:other/site.standard.publication/cold", 0, 2, http.StatusNotFound, "did:plc:other"},
	} {
		t.Run(tc.id, func(t *testing.T) {
			if _, err := db.Writer().Exec("INSERT INTO appview_viewer_feeds VALUES(?, 'publication', ?, ?)", tc.owner, tc.id, thinstore.CursorTimestamp(time.Now().Add(-tc.age))); err != nil {
				t.Fatal(err)
			}
			var listings int
			repo := interleavedSpaceRepository{newSpaceReadStateTestRepository(), func(context.Context, string, string) (readstate.SpaceJournalPage, error) {
				listings++
				return readstate.SpaceJournalPage{}, nil
			}}
			ctx := reqctx.WithAuth(t.Context(), &reqctx.Auth{DID: testViewer})
			ctx = personalspace.WithReader(ctx, testViewer, repo)
			ctx = personalspace.WithSkyreaderReader(ctx, testViewer, repo)
			r := httptest.NewRequestWithContext(ctx, http.MethodGet, "/xrpc/app.thesocialwire.appview.getFeed?kind=publication&id="+url.QueryEscape(tc.id), nil)
			w := httptest.NewRecorder()
			router.ServeHTTP(w, r)
			if w.Code != tc.wantStatus || listings != tc.wantListings {
				t.Fatalf("status=%d, private subscription listings=%d (want %d), body=%s", w.Code, listings, tc.wantListings, w.Body.String())
			}
			if tc.wantStatus == http.StatusOK && w.Header().Get("X-AppView-Feed-Source") != "materialized_projection" {
				t.Fatal("expected materialized feed")
			}
		})
	}
}

func TestPrivateSkyreaderWindowsReadEverySourceWithoutSharedIngestion(t *testing.T) {
	db := testReaderDB(t)
	start := time.Unix(1000, 0).UTC()
	var fetches atomic.Int64
	s := service{db: db, readPrivateRSS: func(_ context.Context, feed string) ([]thinstore.IndexedContentItem, error) {
		fetches.Add(1)
		var content []thinstore.IndexedContentItem
		for i := range 2 {
			content = append(content, thinstore.IndexedContentItem{URI: fmt.Sprintf("%s%d", ingest.PrivateRSSPrefix(feed), i), CreatedAt: start.Add(time.Duration(i) * time.Second), Render: thinstore.ContentRenderFields{Title: "Article", PublishedAt: start.Format(time.RFC3339)}})
		}
		return content, nil
	}}
	var rows []publications.Row
	for i := range 10 {
		feed := fmt.Sprintf("https://private-%d.example/feed?token=private", i)
		rows = append(rows, publications.Row{AuthorDID: thinstore.RssAuthorDID, PublicationID: fmt.Sprintf("rss-%02d", i), SubscriptionPublicationID: "at:space/" + testViewer + "/" + personalspace.SkyreaderSubscriptions + "/self/" + testViewer + "/app.skyreader.feed.subscription/" + fmt.Sprint(i), Scope: publications.Scope{PublicationSiteURLs: []string{feed}}})
	}
	seen := map[string]bool{}
	var cursor *string
	for pageNumber := 0; pageNumber < 20; pageNumber++ {
		before := fetches.Load()
		page, err := s.skyreaderPage(t.Context(), testViewer, rows, pageArgs{limit: 3, cursor: cursor, filter: thinstore.FilterAll})
		if err != nil {
			t.Fatal(err)
		}
		if delta := fetches.Load() - before; delta > privateFeedWindow {
			t.Fatal("unbounded source reads", delta)
		}
		for _, item := range page.Entries {
			if seen[item.EntryID] || strings.Contains(item.EntryID, "private-") {
				t.Fatal("unstable entry id", item)
			}
			seen[item.EntryID] = true
		}
		cursor = page.Cursor
		if cursor == nil {
			break
		}
		if pageNumber == 0 {
			for _, v := range []string{"did:plc:other", testViewer} {
				source := rows
				if v == testViewer {
					source = rows[:len(rows)-1]
				}
				if _, err := s.skyreaderPage(t.Context(), v, source, pageArgs{limit: 3, cursor: cursor, filter: thinstore.FilterAll}); httpx.StatusOf(err) != 400 {
					t.Fatal("cursor not bound to owner and membership", err)
				}
			}
		}
	}
	if len(seen) != 20 || cursor != nil {
		t.Fatalf("seen %d, cursor %v", len(seen), cursor)
	}
	for id := range seen {
		if _, err := db.Writer().Exec("INSERT INTO read_marks(viewer_did,subject_uri,created_at)VALUES(?,?,?)", testViewer, id, start.Format(time.RFC3339)); err != nil {
			t.Fatal(err)
		}
		break
	}
	page, err := s.skyreaderPage(t.Context(), testViewer, rows, pageArgs{limit: 100, filter: thinstore.FilterRead})
	if err != nil {
		t.Fatal(err)
	}
	count := len(page.Entries)
	if page.Cursor != nil {
		page, err = s.skyreaderPage(t.Context(), testViewer, rows, pageArgs{limit: 100, cursor: page.Cursor, filter: thinstore.FilterRead})
		if err != nil {
			t.Fatal(err)
		}
		count += len(page.Entries)
	}
	if count != 1 {
		t.Fatal("wrong private read count", count)
	}
	var stored int
	if err := db.Reader().QueryRow("SELECT count(*) FROM content_items").Scan(&stored); err != nil || stored != 0 {
		t.Fatal("private content entered shared store", stored, err)
	}
	r := httptest.NewRequest("GET", "/v1/appview/entry?entryId=rssentry:private:example", nil)
	r = r.WithContext(reqctx.WithAuth(r.Context(), &reqctx.Auth{DID: testViewer}))
	if err := s.entry(httptest.NewRecorder(), r); httpx.StatusOf(err) != 404 {
		t.Fatal("ungranted private detail readable", err)
	}
}

func TestSkyreaderRateLimitRetainsRetryAfter(t *testing.T) {
	w := httptest.NewRecorder()
	r := httptest.NewRequest(http.MethodGet, "/v1/appview/feed", nil)
	if err := skyreaderFeedError(w, r, &ingest.PrivateRSSRateLimit{Seconds: 120}); err != nil || w.Code != 429 || w.Header().Get("Retry-After") != "120" || !strings.Contains(w.Body.String(), `"retryable":true`) {
		t.Fatalf("rate limit response %d %s %v", w.Code, w.Body.String(), err)
	}
}

func TestPrivateMarkAllStoresOnlyOpaqueArticleKeys(t *testing.T) {
	db := testReaderDB(t)
	const secret = "https://secret.example/feed?key=private"
	entries := []privateArticle{{item: thinstore.EntryListItem{EntryID: ingest.PrivateRSSPrefix(secret) + "article"}}}
	result, err := markAll(t.Context(), db, testViewer, nil, entries...)
	if err != nil || result.Marked != 1 || len(result.Boundaries) != 0 {
		t.Fatal(result, err)
	}
	var id string
	if err := db.Reader().QueryRow("SELECT subject_uri FROM read_marks WHERE viewer_did=?", testViewer).Scan(&id); err != nil || id != entries[0].item.EntryID || strings.Contains(id, "secret.example") {
		t.Fatal("unexpected private selection evidence", id, err)
	}
	for _, table := range []string{"appview_publication_scopes", "appview_publication_read_floors", "appview_feed_publications", "content_items"} {
		var count int
		if err := db.Reader().QueryRow("SELECT count(*) FROM " + table).Scan(&count); err != nil || count != 0 {
			t.Fatal("private membership was persisted", table, count, err)
		}
	}
}

func TestHistoricalRSSReadMarksResolveLocallyAndRespectLaterPrivateUnread(t *testing.T) {
	db := testReaderDB(t)
	ctx := t.Context()
	const feed = "https://old.example/feed"
	const key = "guid:old"
	old := "rssentry:" + base64.RawURLEncoding.EncodeToString([]byte(`{"f":"http://old.example/feed","k":"guid:old"}`))
	opaque := ingest.PrivateRSSArticleID(feed, key)
	article := []privateArticle{{item: thinstore.EntryListItem{EntryID: opaque}, historical: true}}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	if _, err := db.ExecContext(ctx, "INSERT INTO read_marks(viewer_did,subject_uri,created_at)VALUES(?,?,?)", testViewer, old, now); err != nil {
		t.Fatal(err)
	}
	if err := privateReadStates(ctx, db.Reader(), testViewer, article); err != nil || !article[0].item.IsRead {
		t.Fatal("historical read not retained", err)
	}
	if err := privateReadStates(ctx, db.Reader(), "did:plc:other", article); err != nil || article[0].item.IsRead {
		t.Fatal("cross-viewer mark", err)
	}
	article[0].historical = false
	if err := privateReadStates(ctx, db.Reader(), testViewer, article); err != nil || article[0].item.IsRead {
		t.Fatal("canonical-only source read unrelated historical alias", err)
	}
	article[0].historical = true
	if _, err := db.ExecContext(ctx, "INSERT INTO appview_pds_read_state_exact VALUES(?,?,2,0,?)", testViewer, opaque, now); err != nil {
		t.Fatal(err)
	}
	if err := privateReadStates(ctx, db.Reader(), testViewer, article); err != nil || article[0].item.IsRead {
		t.Fatal("old read overrode current unread", err)
	}
	var count int
	if err := db.Reader().QueryRow("SELECT count(*) FROM read_marks WHERE viewer_did=?", testViewer).Scan(&count); err != nil || count != 1 {
		t.Fatal("alias resolution wrote new state", count, err)
	}
}
