package reader

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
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
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

func TestUnreadCountsRecoverPrivatePublicationsOmittedFromBootstrap(t *testing.T) {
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
	if _, err := db.Writer().Exec("INSERT INTO sidebar_projection_cache(viewer_did,json_body,cached_at,expires_at) VALUES(?,?,?,?)", testViewer, string(body), stamp, thinstore.CursorTimestamp(now.Add(time.Hour))); err != nil {
		t.Fatal(err)
	}
	space := newSpaceReadStateTestRepository()
	var ids []string
	read := []string{items[1]}
	for i := range privateFeedWindow + 1 {
		feed := fmt.Sprintf("https://reader-%d.example/feed", i)
		space.put(t, atproto.CollectionSkyreaderSubscription, fmt.Sprint(i), map[string]any{"$type": atproto.CollectionSkyreaderSubscription, "feedUrl": feed})
		ids = append(ids, atproto.RSSPublicationPrefix+atproto.EncodeBase64URL([]byte(feed)))
		if i == 0 {
			space.put(t, atproto.CollectionSkyreaderSubscription, "duplicate", map[string]any{"$type": atproto.CollectionSkyreaderSubscription, "feedUrl": feed})
			read = append(read, ingest.PrivateRSSArticleID(feed, "story"))
		}
	}
	for _, subject := range read {
		if _, err := db.Writer().Exec("INSERT INTO read_marks(viewer_did,subject_uri,created_at) VALUES(?,?,?)", testViewer, subject, stamp); err != nil {
			t.Fatal(err)
		}
	}
	location, err := json.Marshal(map[string]string{"storage": "space", "spaceUri": space.scope.SpaceURI})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Writer().Exec("UPDATE appview_pds_read_state_authority SET manifest=?, manifest_cid='migrated', projection_ready=1 WHERE viewer_did=?", string(location), testViewer); err != nil {
		t.Fatal(err)
	}
	var fetched atomic.Int32
	s := service{db: db, publications: publications.New(db, nil), readPrivateRSS: func(_ context.Context, feed string) ([]thinstore.IndexedContentItem, error) {
		fetched.Add(1)
		return []thinstore.IndexedContentItem{{URI: ingest.PrivateRSSArticleID(feed, "story"), CreatedAt: now, Render: thinstore.ContentRenderFields{Title: "Story", PublishedAt: stamp}}}, nil
	}}
	ctx := personalspace.WithReader(reqctx.WithAuth(t.Context(), &reqctx.Auth{DID: testViewer}), testViewer, space)
	router := httpx.NewRouter()
	const bootstrap = "/v1/appview/bootstrap-stream"
	const counts = "/xrpc/app.thesocialwire.appview.getUnreadCounts"
	group := router.Group().Use(s.requireReadState)
	group.Get(bootstrap, s.bootstrap)
	group.Get(counts, s.unreadCounts)
	request := func(path string, want int) *httptest.ResponseRecorder {
		t.Helper()
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequestWithContext(ctx, http.MethodGet, path, nil))
		if w.Code != want {
			t.Fatalf("%s: status %d, body %s", path, w.Code, w.Body.String())
		}
		return w
	}
	var baseline struct {
		Counts  map[string]int `json:"counts"`
		Replace []string       `json:"replacePublicationIds"`
	}
	for line := range strings.SplitSeq(strings.TrimSpace(request(bootstrap, 200).Body.String()), "\n") {
		var event struct {
			Unread json.RawMessage `json:"unreadCounts"`
		}
		if err := json.Unmarshal([]byte(line), &event); err != nil {
			t.Fatal(err)
		}
		if len(event.Unread) > 0 {
			if err := json.Unmarshal(event.Unread, &baseline); err != nil {
				t.Fatal(err)
			}
		}
	}
	if fetched.Load() != 0 || len(baseline.Counts) != 1 || baseline.Counts["publication"] != 1 || !slices.Equal(baseline.Replace, []string{"publication"}) {
		t.Fatalf("bootstrap fetched=%d, counts=%v, replaced=%v", fetched.Load(), baseline.Counts, baseline.Replace)
	}
	get := func(ids []string, want int) *httptest.ResponseRecorder {
		return request(counts+"?"+url.Values{"publicationIds": ids}.Encode(), want)
	}
	get(ids, http.StatusBadRequest)
	if fetched.Load() != 0 {
		t.Fatal("oversized lookup contacted private publishers")
	}
	for batch := range slices.Chunk(ids, privateFeedWindow) {
		var result struct {
			Counts map[string]int `json:"counts"`
		}
		if err := json.Unmarshal(get(batch, 200).Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		for _, id := range batch {
			want := 1
			if id == ids[0] {
				want = 0
			}
			if count, present := result.Counts[id]; !present || count != want {
				t.Fatalf("id=%s got=%v want=%d", id, result.Counts, want)
			}
		}
	}
	if int(fetched.Load()) != len(ids) {
		t.Fatalf("private fetches: %d", fetched.Load())
	}
}

func TestUnreadCountsReturnHealthyPrivateTotalsWhenOneFeedIsUnavailableAndSidebarCacheIsCold(t *testing.T) {
	db := testReaderDB(t)
	now := time.Now().UTC()
	stamp := thinstore.CursorTimestamp(now)
	space := newSpaceReadStateTestRepository()
	healthyFeed := "https://healthy.example/feed"
	brokenFeed := "https://broken.example/feed"
	space.put(t, atproto.CollectionSkyreaderSubscription, "healthy", map[string]any{"$type": atproto.CollectionSkyreaderSubscription, "feedUrl": healthyFeed})
	space.put(t, atproto.CollectionSkyreaderSubscription, "broken", map[string]any{"$type": atproto.CollectionSkyreaderSubscription, "feedUrl": brokenFeed})
	healthyID := atproto.RSSPublicationPrefix + atproto.EncodeBase64URL([]byte(healthyFeed))
	brokenID := atproto.RSSPublicationPrefix + atproto.EncodeBase64URL([]byte(brokenFeed))
	location, err := json.Marshal(map[string]string{"storage": "space", "spaceUri": space.scope.SpaceURI})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Writer().Exec("INSERT INTO appview_pds_read_state_authority(viewer_did,manifest,manifest_cid,projection_ready,last_accessed_at) VALUES(?,?,'migrated',1,?)", testViewer, string(location), stamp); err != nil {
		t.Fatal(err)
	}
	// Notice: no sidebar_projection_cache row and nil RepoClient — unreadCounts must
	// not fall back to sidebar discovery to resolve private RSS subscriptions.
	s := service{db: db, publications: publications.New(db, nil), readPrivateRSS: func(_ context.Context, feed string) ([]thinstore.IndexedContentItem, error) {
		if feed == brokenFeed {
			return nil, fmt.Errorf("private feed unavailable")
		}
		return []thinstore.IndexedContentItem{
			{URI: ingest.PrivateRSSArticleID(feed, "1"), CreatedAt: now, Render: thinstore.ContentRenderFields{Title: "One", PublishedAt: stamp}},
			{URI: ingest.PrivateRSSArticleID(feed, "2"), CreatedAt: now, Render: thinstore.ContentRenderFields{Title: "Two", PublishedAt: stamp}},
		}, nil
	}}
	ctx := personalspace.WithSkyreaderReader(reqctx.WithAuth(t.Context(), &reqctx.Auth{DID: testViewer}), testViewer, space)
	router := httpx.NewRouter()
	router.Group().Use(s.requireReadState).Get("/xrpc/app.thesocialwire.appview.getUnreadCounts", s.unreadCounts)
	w := httptest.NewRecorder()
	q := url.Values{"publicationIds": {healthyID, brokenID}}.Encode()
	router.ServeHTTP(w, httptest.NewRequestWithContext(ctx, http.MethodGet, "/xrpc/app.thesocialwire.appview.getUnreadCounts?"+q, nil))
	if w.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	var payload struct {
		Counts   map[string]int `json:"counts"`
		Accuracy string         `json:"accuracy"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if payload.Counts[healthyID] != 2 || payload.Counts[brokenID] != 0 || payload.Accuracy != "estimated" {
		t.Fatalf("unexpected payload: %+v", payload)
	}
}
