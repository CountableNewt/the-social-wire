package reader

import (
	"context"
	"database/sql"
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
	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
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

const selectionFeed = "https://private.example/feed?token=secret"

func bulkSelectionFixture(t *testing.T) (*service, context.Context, []string) {
	t.Helper()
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
	const feed = selectionFeed
	space.put(t, atproto.CollectionSkyreaderSubscription, "private", map[string]any{"$type": atproto.CollectionSkyreaderSubscription, "feedUrl": feed})
	ctx := personalspace.WithReader(reqctx.WithAuth(t.Context(), &reqctx.Auth{DID: testViewer}), testViewer, space)
	s := service{db: db, publications: publications.New(db, nil), readPrivateRSS: func(_ context.Context, feed string) ([]thinstore.IndexedContentItem, error) {
		return []thinstore.IndexedContentItem{{URI: ingest.PrivateRSSArticleID(feed, "story"), CreatedAt: now, Render: thinstore.ContentRenderFields{Title: "Story", PublishedAt: stamp}}}, nil
	}}
	if err := changeReadMark(ctx, db, testViewer, items[1], now, true); err != nil {
		t.Fatal(err)
	}
	return &s, ctx, items
}

func TestPrepareMixedMarkAllReturnsOnlyUnreadIDs(t *testing.T) {
	s, ctx, items := bulkSelectionFixture(t)
	const feed = selectionFeed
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

func prepareSelectionRequest(t *testing.T, s *service, ctx context.Context, request any) (preparedSelection, error) {
	t.Helper()
	raw, err := json.Marshal(request)
	if err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequestWithContext(ctx, http.MethodPost, "/xrpc/app.thesocialwire.appview.prepareReadState", strings.NewReader(string(raw)))
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	var selection preparedSelection
	if err := s.prepareReadState(w, r); err != nil {
		return selection, err
	}
	if strings.Contains(w.Body.String(), "secret") {
		t.Fatal("private URL exposed")
	}
	if err := json.Unmarshal(w.Body.Bytes(), &selection); err != nil {
		t.Fatal(err)
	}
	return selection, nil
}

func TestPrepareUnreadExactPrivateAndMixed(t *testing.T) {
	s, ctx, items := bulkSelectionFixture(t)
	privateID := atproto.RSSPublicationPrefix + atproto.EncodeBase64URL([]byte(selectionFeed))
	story := ingest.PrivateRSSArticleID(selectionFeed, "story")
	if err := changeReadMark(ctx, s.db, testViewer, story, time.Now(), true); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		scope map[string]any
		want  []string
	}{
		{map[string]any{"kind": "publication", "publicationId": privateID}, []string{story}},
		{map[string]any{"kind": "subscribed"}, []string{story, items[2], items[1]}},
		{map[string]any{"kind": "publications", "publicationIds": []string{privateID, "publication", privateID}}, []string{story, items[2], items[1]}},
	} {
		got, err := prepareSelectionRequest(t, s, ctx, map[string]any{"state": "unread", "scope": tc.scope, "previewSubjectUris": []string{story, story, items[0], "unknown"}})
		if err != nil {
			t.Fatal(err)
		}
		if got.State != readstate.StateUnread || got.Selection != readstate.SelectionExact || got.SubjectURIs == nil || !slices.Equal(*got.SubjectURIs, tc.want) || got.PreviewSubjectURIs == nil || !slices.Equal(*got.PreviewSubjectURIs, []string{story}) {
			t.Fatalf("unexpected exact selection %+v want %v", got, tc.want)
		}
	}
	s.readPrivateRSS = func(context.Context, string) ([]thinstore.IndexedContentItem, error) {
		return nil, errors.New("offline")
	}
	if _, err := prepareSelectionRequest(t, s, ctx, map[string]any{"state": "unread", "scope": map[string]string{"kind": "subscribed"}}); err == nil {
		t.Fatal("prepared partial unread selection")
	}
}

func TestPrepareUnreadBoundariesOverrideEarlierReads(t *testing.T) {
	s, ctx, items := bulkSelectionFixture(t)
	got, err := prepareSelectionRequest(t, s, ctx, map[string]any{"state": "unread", "scope": map[string]any{"kind": "publications", "publicationIds": []string{"publication", "publication"}}, "previewSubjectUris": items})
	if err != nil {
		t.Fatal(err)
	}
	if got.State != readstate.StateUnread || got.Selection != readstate.SelectionBoundaries || got.Boundaries == nil || len(*got.Boundaries) != 1 || got.PreviewSubjectURIs == nil || !slices.Equal(*got.PreviewSubjectURIs, items[1:]) {
		t.Fatalf("unexpected boundary selection %+v", got)
	}
	ops := []readstate.Operation{
		readstate.NewExactOperation("prior", 1, readstate.StateRead, got.ActedAt, items, nil),
		readstate.NewBoundaryOperation("reopen", 2, got.State, got.ActedAt, *got.Boundaries),
		readstate.NewExactOperation("later", 3, readstate.StateRead, got.ActedAt, items[2:], nil),
	}
	projection, err := readstate.NewProjection(ops, 3, readstate.ProjectionSource{})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.db.Write(ctx, func(tx *sql.Tx) error { return installProjection(ctx, tx, testViewer, "{}", "cid", projection, nil) }); err != nil {
		t.Fatal(err)
	}
	for i, id := range items {
		subject := readstate.Subject{URI: id}
		var created string
		var marked bool
		if err := s.db.Reader().QueryRowContext(ctx, `SELECT author_did,publication_site,created_at,EXISTS(SELECT 1 FROM read_marks WHERE viewer_did=? AND subject_uri=ci.uri) FROM content_items ci WHERE ci.uri=?`, testViewer, id).Scan(&subject.AuthorDID, &subject.PublicationSite, &created, &marked); err != nil {
			t.Fatal(err)
		}
		subject.CreatedAt, err = readstate.ParseDate(created)
		if err != nil {
			t.Fatal(err)
		}
		resolved := projection.Resolve(subject)
		if marked != (i != 1) || resolved.IsRead != marked {
			t.Fatalf("id=%s sql=%v journal=%+v", id, marked, resolved)
		}
	}
}

func TestPrepareUnreadRejectsInvalidSelections(t *testing.T) {
	s, ctx, _ := bulkSelectionFixture(t)
	for _, req := range []map[string]any{
		{"state": "other"}, {"state": ""}, {"state": nil}, {"before": "2026-01-01T00:00:00Z"}, {"timeZone": "UTC"}, {"referenceDate": "2026-01-01"},
		{"previewSubjectUris": []string{"  "}}, {"previewSubjectUris": []string{strings.Repeat("x", 2049)}}, {"previewSubjectUris": strings.Split(strings.Repeat("x,", 1000)+"x", ",")},
		{"scope": map[string]any{"kind": "publications", "publicationIds": []string{"publication", "unknown"}}},
		{"scope": map[string]any{"kind": "publications", "publicationIds": []string{}}},
		{"scope": map[string]any{"kind": "publications", "publicationIds": strings.Split(strings.Repeat("publication,", 5000)+"publication", ",")}},
		{"state": "read", "scope": map[string]any{"kind": "publications", "publicationIds": []string{"publication"}}},
	} {
		if _, ok := req["scope"]; !ok {
			req["scope"] = map[string]string{"kind": "subscribed"}
		}
		if _, ok := req["state"]; !ok {
			req["state"] = "unread"
		}
		if _, err := prepareSelectionRequest(t, s, ctx, req); httpx.StatusOf(err) != 400 {
			t.Fatalf("unexpected error %v", err)
		}
	}
}

func TestPrepareReusesPrivateFeedButNotReadState(t *testing.T) {
	s, ctx, items := bulkSelectionFixture(t)
	source, calls := s.readPrivateRSS, 0
	s.privateFeeds = newPrivateFeedCache()
	s.readPrivateRSS = func(ctx context.Context, feed string) ([]thinstore.IndexedContentItem, error) {
		calls++
		return source(ctx, feed)
	}
	private := ingest.PrivateRSSArticleID(selectionFeed, "story")
	prepare := func() []string {
		t.Helper()
		w := httptest.NewRecorder()
		r := httptest.NewRequestWithContext(ctx, http.MethodPost, "/xrpc/app.thesocialwire.appview.prepareReadState", strings.NewReader(`{"scope":{"kind":"subscribed"}}`))
		r.Header.Set("Content-Type", "application/json")
		if err := traceReadState("prepare", s.prepareReadState)(w, r); err != nil {
			t.Fatal(err)
		}
		timing := w.Header().Get("Server-Timing")
		for _, phase := range []string{"sidebar", "private_rss", "db", "read_state_total"} {
			if !strings.Contains(timing, phase+";dur=") {
				t.Fatalf("missing %s in %q", phase, timing)
			}
		}
		if strings.Contains(timing, "http") {
			t.Fatalf("timing exposes a feed: %q", timing)
		}
		var selection preparedSelection
		if err := json.Unmarshal(w.Body.Bytes(), &selection); err != nil {
			t.Fatal(err)
		}
		if selection.SubjectURIs == nil {
			return nil
		}
		return *selection.SubjectURIs
	}
	if got := prepare(); !slices.Equal(got, []string{private, items[2]}) {
		t.Fatalf("first selection %v", got)
	}
	if err := changeReadMark(ctx, s.db, testViewer, private, time.Now(), true); err != nil {
		t.Fatal(err)
	}
	if got := prepare(); slices.Contains(got, private) {
		t.Fatalf("cached feed hid a new read mark: %v", got)
	}
	if calls != 1 {
		t.Fatalf("downloaded the feed %d times", calls)
	}
}
