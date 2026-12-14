package reader

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/ingest"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/personalspace"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/publications"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

func refreshPrivateRows(count int) []publications.Row {
	rows := make([]publications.Row, count)
	for i := range rows {
		rows[i] = publications.Row{
			AuthorDID: thinstore.RssAuthorDID, PublicationID: fmt.Sprintf("rss-%02d", i),
			SubscriptionPublicationID: "at:space/" + testViewer + "/private",
			Scope:                     publications.Scope{PublicationSiteURLs: []string{fmt.Sprintf("https://private-%02d.example/feed?token=secret", i)}},
		}
	}
	return rows
}

func checkPrivateResponse(t *testing.T, page skyreaderPageResult, partial, more string) {
	t.Helper()
	w := httptest.NewRecorder()
	if err := page.writeFeed(w); err != nil {
		t.Fatal(err)
	}
	if w.Code != http.StatusOK || w.Header().Get("Cache-Control") != "private, no-store" ||
		w.Header().Get("X-AppView-Private-RSS-Partial") != partial || w.Header().Get("X-AppView-Private-RSS-More") != more {
		t.Fatalf("unexpected private feed response %d %v", w.Code, w.Header())
	}
	if strings.Contains(w.Body.String()+fmt.Sprint(w.Header()), "secret") {
		t.Fatal("private feed URL exposed")
	}
}

func TestPrivateRefreshFailedWindowRetainsContinuation(t *testing.T) {
	for _, mixed := range []bool{false, true} {
		t.Run(fmt.Sprintf("mixed=%t", mixed), func(t *testing.T) {
			db := testReaderDB(t)
			seedFeedSnapshot(t, db)
			rows := refreshPrivateRows(privateFeedWindow + 1)
			healthy := rows[privateFeedWindow].Scope.PublicationSiteURLs[0]
			if mixed {
				rows = append(rows, publications.Row{PublicationID: "public", AuthorDID: testAuthor, Scope: publications.Scope{AuthorDID: testAuthor}})
			}
			var calls atomic.Int32
			s := service{db: db, readPrivateRSS: func(_ context.Context, feed string) ([]thinstore.IndexedContentItem, error) {
				calls.Add(1)
				if feed != healthy {
					return nil, fmt.Errorf("failed %s", feed)
				}
				return []thinstore.IndexedContentItem{{URI: ingest.PrivateRSSArticleID(feed, "story"), CreatedAt: time.Unix(1000, 0), Render: thinstore.ContentRenderFields{Title: "Story"}}}, nil
			}}
			args := pageArgs{limit: 10, filter: thinstore.FilterAll}
			page, err := s.skyreaderPage(t.Context(), testViewer, rows, args)
			if err != nil || len(page.Entries) != 0 || page.Cursor == nil || calls.Load() != privateFeedWindow {
				t.Fatalf("page=%+v err=%v fetches=%d", page, err, calls.Load())
			}
			checkPrivateResponse(t, page, "true", "true")
			args.cursor = page.Cursor
			page, err = s.skyreaderPage(t.Context(), testViewer, rows, args)
			if err != nil || len(page.Entries) != 1 || page.Cursor != nil || calls.Load() != privateFeedWindow+1 {
				t.Fatalf("page=%+v err=%v fetches=%d", page, err, calls.Load())
			}
			checkPrivateResponse(t, page, "", "")
			s.readPrivateRSS = func(context.Context, string) ([]thinstore.IndexedContentItem, error) {
				return nil, errors.New("offline")
			}
			page, err = s.skyreaderPage(t.Context(), testViewer, rows, args)
			if httpx.StatusOf(err) != 503 || page.Cursor != nil {
				t.Fatalf("terminal error %v page %+v", err, page)
			}
			s.readPrivateRSS = func(context.Context, string) ([]thinstore.IndexedContentItem, error) {
				return nil, &ingest.PrivateRSSRateLimit{Seconds: 60}
			}
			_, err = s.skyreaderPage(t.Context(), testViewer, rows, args)
			var rate *ingest.PrivateRSSRateLimit
			if !errors.As(err, &rate) || rate.Seconds != 60 {
				t.Fatalf("lost rate limit %v", err)
			}
		})
	}
}

func TestPrivateRefreshSeparatesFailureFromMoreWindows(t *testing.T) {
	rows := refreshPrivateRows(privateFeedWindow + 1)
	healthy := rows[0].Scope.PublicationSiteURLs[0]
	s := service{db: testReaderDB(t), readPrivateRSS: func(_ context.Context, feed string) ([]thinstore.IndexedContentItem, error) {
		if feed != healthy {
			return nil, errors.New("offline")
		}
		return nil, nil
	}}
	args := pageArgs{limit: 1, filter: thinstore.FilterAll}
	page, err := s.skyreaderPage(t.Context(), testViewer, rows[:2], args)
	if err != nil || page.Cursor != nil {
		t.Fatalf("partial final window %v %v", page, err)
	}
	checkPrivateResponse(t, page, "true", "")
	s.readPrivateRSS = func(_ context.Context, feed string) ([]thinstore.IndexedContentItem, error) {
		return []thinstore.IndexedContentItem{{URI: ingest.PrivateRSSArticleID(feed, "story"), CreatedAt: time.Unix(1000, 0), Render: thinstore.ContentRenderFields{Title: "Story"}}}, nil
	}
	page, err = s.skyreaderPage(t.Context(), testViewer, rows, args)
	if err != nil || page.Cursor == nil {
		t.Fatalf("missing continuation %v %v", page, err)
	}
	position, ok := decodeSkyreaderCursor(*page.Cursor)
	if !ok || position.Offset != 0 || position.After == "" {
		t.Fatalf("skipped current window %+v", position)
	}
	checkPrivateResponse(t, page, "", "true")
}

func TestGetFeedMixedPublicArticlesWithPrivateOutage(t *testing.T) {
	db := testReaderDB(t)
	seedFeedSnapshot(t, db)
	items := seedItems(t, db)
	now := time.Now().UTC()
	stamp := thinstore.CursorTimestamp(now)
	pub := testPub
	public := publications.Row{PublicationID: "publication", AuthorDID: testAuthor, Scope: publications.Scope{AuthorDID: testAuthor, PublicationAtURI: &pub}}
	sidebar := publications.Sidebar{ViewerDID: testViewer, RefreshedAt: stamp, AllRows: []publications.Row{public}, UnfolderedRows: []publications.Row{public}, Storage: "space", IncludesPublicConfiguration: true}
	body, err := json.Marshal(sidebar)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.Writer().Exec("INSERT INTO sidebar_projection_cache(viewer_did,json_body,cached_at,expires_at) VALUES(?,?,?,?)", testViewer, string(body), stamp, thinstore.CursorTimestamp(now.Add(time.Hour))); err != nil {
		t.Fatal(err)
	}
	space := newSpaceReadStateTestRepository()
	space.put(t, atproto.CollectionSkyreaderSubscription, "failed", map[string]any{"$type": atproto.CollectionSkyreaderSubscription, "feedUrl": "https://private.example/feed?token=secret"})
	ctx := personalspace.WithReader(reqctx.WithAuth(t.Context(), &reqctx.Auth{DID: testViewer}), testViewer, space)
	s := service{db: db, publications: publications.New(db, nil), readPrivateRSS: func(_ context.Context, feed string) ([]thinstore.IndexedContentItem, error) {
		return nil, fmt.Errorf("offline %s", feed)
	}}
	w := httptest.NewRecorder()
	r := httptest.NewRequestWithContext(ctx, http.MethodGet, "/xrpc/app.thesocialwire.appview.getFeed?kind=subscribed", nil)
	if err := s.feed(w, r); err != nil {
		t.Fatal(err)
	}
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), items[1]) || w.Header().Get("X-AppView-Private-RSS-Partial") != "true" || w.Header().Get("X-AppView-Private-RSS-More") != "" || strings.Contains(w.Body.String()+fmt.Sprint(w.Header()), "secret") {
		t.Fatalf("mixed feed status=%d headers=%v body=%s", w.Code, w.Header(), w.Body.String())
	}
}
