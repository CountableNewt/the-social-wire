package reader

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/ingest"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/personalspace"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/publications"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

func TestBulkSourcesDeduplicatesPrivateMembershipBeforeFetch(t *testing.T) {
	feeds := refreshPrivateRows(2)
	rows := []publications.Row{{PublicationID: "public", AuthorDID: testAuthor}}
	for range 501 {
		rows = append(rows, feeds[0])
	}
	rows = append(rows, feeds[1])
	public, private := splitBulkRows(rows)
	if len(public) != 1 || public[0].PublicationID != "public" || len(private) != 2 || private[0].PublicationID != feeds[0].PublicationID || private[1].PublicationID != feeds[1].PublicationID {
		t.Fatalf("public=%d private=%d", len(public), len(private))
	}
	var calls atomic.Int32
	s := service{readPrivateRSS: func(_ context.Context, feed string) ([]thinstore.IndexedContentItem, error) {
		calls.Add(1)
		return []thinstore.IndexedContentItem{{URI: ingest.PrivateRSSArticleID(feed, "story"), CreatedAt: time.Unix(1000, 0), Render: thinstore.ContentRenderFields{Title: "Story"}}}, nil
	}}
	articles, err := s.privateArticles(t.Context(), private, false, false)
	if err != nil || calls.Load() != 2 || len(articles) != 2 || articles[0].item.EntryID == articles[1].item.EntryID {
		t.Fatalf("calls=%d articles=%d err=%v", calls.Load(), len(articles), err)
	}
}

func TestPrepareMixedMarkAllReturnsOnlyUnreadIDs(t *testing.T) {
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
	const feed = "https://private.example/feed?token=secret"
	space.put(t, atproto.CollectionSkyreaderSubscription, "private", map[string]any{"$type": atproto.CollectionSkyreaderSubscription, "feedUrl": feed})
	ctx := personalspace.WithReader(reqctx.WithAuth(t.Context(), &reqctx.Auth{DID: testViewer}), testViewer, space)
	s := service{db: db, publications: publications.New(db, nil), readPrivateRSS: func(_ context.Context, feed string) ([]thinstore.IndexedContentItem, error) {
		return []thinstore.IndexedContentItem{{URI: ingest.PrivateRSSArticleID(feed, "story"), CreatedAt: now, Render: thinstore.ContentRenderFields{Title: "Story", PublishedAt: stamp}}}, nil
	}}
	if err := changeReadMark(ctx, db, testViewer, items[1], now, true); err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	r := httptest.NewRequestWithContext(ctx, http.MethodPost, "/xrpc/app.thesocialwire.appview.prepareReadState", strings.NewReader(`{"scope":{"kind":"subscribed"}}`))
	r.Header.Set("Content-Type", "application/json")
	if err := s.prepareReadState(w, r); err != nil {
		t.Fatal(err)
	}
	var selection preparedSelection
	if err := json.Unmarshal(w.Body.Bytes(), &selection); err != nil {
		t.Fatal(err)
	}
	want := []string{ingest.PrivateRSSArticleID(feed, "story"), items[2]}
	if selection.Selection != readstate.SelectionExact || selection.Calendar != nil || selection.SubjectURIs == nil || !slices.Equal(*selection.SubjectURIs, want) || strings.Contains(w.Body.String(), "secret") {
		t.Fatalf("unexpected mixed selection %s", w.Body.String())
	}
}

func TestMarkAllURIQueryStopsAtSelectionLimit(t *testing.T) {
	db := testReaderDB(t)
	seedItems(t, db)
	limit := errors.New("selection full")
	count := 0
	err := forEachUnreadURI(t.Context(), db.Reader(), testViewer, []thinstore.PublicationScope{{PublicationID: "all", AuthorDID: testAuthor}}, func(string) error {
		count++
		return limit
	})
	if !errors.Is(err, limit) || count != 1 {
		t.Fatalf("calls=%d err=%v", count, err)
	}
}

func BenchmarkMixedMarkAllPublicSelection(b *testing.B) {
	db, scopes, _ := readAgePerformanceFixture(b)
	for _, mode := range []string{"with-dates", "uri-only"} {
		b.Run(mode, func(b *testing.B) {
			b.ReportAllocs()
			for b.Loop() {
				count := 0
				collect := func(string) error { count++; return nil }
				var err error
				if mode == "uri-only" {
					err = forEachUnreadURI(b.Context(), db.Reader(), testViewer, scopes, collect)
				} else {
					err = forEachUnread(b.Context(), db.Reader(), testViewer, scopes, func(uri string, _ time.Time) error { return collect(uri) })
				}
				if err != nil || count != 5000 {
					b.Fatalf("selected=%d error=%v", count, err)
				}
			}
		})
	}
}
