package podcasts

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

const fixtureFeed = `<?xml version="1.0"?>
<rss xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:podcast="https://podcastindex.org/namespace/1.0">
<channel>
<title>Fixture Radio</title>
<description>Talk about fixtures.</description>
<podcast:guid>fixture-guid</podcast:guid>
<itunes:image href="https://cdn.example/show.jpg"/>
<podcast:person role="host" img="https://cdn.example/host.jpg">Ada Host</podcast:person>
<item>
 <title>Episode One</title><guid>one</guid><pubDate>Mon, 02 Nov 2026 10:00:00 +0000</pubDate>
 <enclosure url="https://cdn.example/one.mp3" type="audio/mpeg" length="1"/>
 <itunes:duration>01:02:03</itunes:duration>
 <podcast:chapters url="https://cdn.example/one.json" type="application/json+chapters"/>
 <podcast:transcript url="https://cdn.example/one.vtt" type="text/vtt"/>
</item>
<item>
 <title>Episode Two</title><guid>two</guid><pubDate>Mon, 09 Nov 2026 10:00:00 +0000</pubDate>
 <enclosure url="https://cdn.example/two.mp3" type="audio/mpeg" length="1"/>
</item>
<item><title>Not Audio</title><guid>video</guid><enclosure url="https://cdn.example/v.mp4" type="video/mp4"/></item>
</channel></rss>`

func newTestService(t *testing.T) (*Service, *httpx.Router) {
	t.Helper()
	db, err := sqlitedb.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	service := &Service{Database: db, Now: func() time.Time { return now }}
	router := httpx.NewRouter()
	service.Register(router.Group(httpx.XRPCErrors()), router)
	return service, router
}

func call(t *testing.T, router http.Handler, viewer, method, endpoint, body string, want int) string {
	t.Helper()
	request := httptest.NewRequest(method, rpcPrefix+endpoint, strings.NewReader(body))
	if body != "" {
		request.Header.Set("Content-Type", "application/json")
	}
	if viewer != "" {
		request = request.WithContext(reqctx.WithAuth(request.Context(), &reqctx.Auth{DID: viewer}))
	}
	result := httptest.NewRecorder()
	router.ServeHTTP(result, request)
	if result.Code != want {
		t.Fatalf("%s %s returned %d, want %d (%s)", method, endpoint, result.Code, want, result.Body.String())
	}
	return result.Body.String()
}

func seed(t *testing.T, service *Service) resolveResult {
	t.Helper()
	show, episodes, err := ParseRSS([]byte(fixtureFeed), "https://feeds.example/fixture.xml")
	if err != nil {
		t.Fatal(err)
	}
	result := resolveResult{Show: show, Episodes: episodes}
	if err := service.savePublicCatalog(t.Context(), &result); err != nil {
		t.Fatal(err)
	}
	return result
}

func TestParseRSSKeepsAudioMetadata(t *testing.T) {
	show, episodes, err := ParseRSS([]byte(fixtureFeed), "https://feeds.example/fixture.xml")
	if err != nil {
		t.Fatal(err)
	}
	if show.Title != "Fixture Radio" || show.ID != "podcast:"+Identity("fixture-guid") || len(show.Hosts) != 1 || show.Hosts[0].Name != "Ada Host" {
		t.Fatalf("unexpected show: %+v", show)
	}
	if len(episodes) != 2 {
		t.Fatalf("expected two audio episodes, got %d", len(episodes))
	}
	one := episodes[0]
	if one.DurationSeconds == nil || *one.DurationSeconds != 3723 || stringPtr(one.ChapterSourceURL) != "https://cdn.example/one.json" ||
		len(one.Transcripts) != 1 || one.Transcripts[0].Type != "text/vtt" || one.PublishedAt != "2026-11-02T10:00:00Z" {
		t.Fatalf("unexpected episode: %+v", one)
	}
}

func TestPublicFeedPolicyRoutesTokenizedFeedsToPrivatePath(t *testing.T) {
	for raw, want := range map[string]bool{
		"https://feeds.example/show.xml":            true,
		"https://feeds.example/show?format=rss":     true,
		"https://feeds.example/show?token=abc":      false,
		"http://feeds.example/show.xml":             false,
		"https://user:pass@feeds.example/show.xml":  false,
		"https://feeds.example/show.xml#credential": false,
	} {
		if got := publicRSSAllowed(raw); got != want {
			t.Errorf("publicRSSAllowed(%q)=%v, want %v", raw, got, want)
		}
	}
	_, router := newTestService(t)
	body := call(t, router, "did:plc:viewer", http.MethodPost, "resolveShow", `{"url":"https://feeds.example/show?token=abc"}`, 400)
	if !strings.Contains(body, "PrivateFeed") {
		t.Fatalf("tokenized feed must be routed to the private path: %s", body)
	}
}

func TestSubscriptionsEnrollKnownShowsAndReportMissing(t *testing.T) {
	service, router := newTestService(t)
	seeded := seed(t, service)
	viewer := "did:plc:viewer"
	body := call(t, router, viewer, http.MethodPost, "putSubscriptions",
		`{"subscriptions":[{"showId":"`+seeded.Show.ID+`"},{"showId":"https://feeds.example/fixture.xml"},{"showId":"podcast:unknown"}]}`, 200)
	var reply struct {
		Shows   []Show   `json:"shows"`
		Missing []string `json:"missing"`
	}
	if err := json.Unmarshal([]byte(body), &reply); err != nil {
		t.Fatal(err)
	}
	if len(reply.Shows) != 1 || reply.Shows[0].ID != seeded.Show.ID || len(reply.Missing) != 1 || reply.Missing[0] != "podcast:unknown" {
		t.Fatalf("unexpected subscription reply: %s", body)
	}
	call(t, router, viewer, http.MethodPost, "putSubscriptions", `{"subscriptions":[{"showId":"private-podcast:show:x"}]}`, 400)
	call(t, router, viewer, http.MethodPost, "putSubscriptions", `{"subscriptions":[]}`, 200)
	var enrolled int
	if err := service.Database.Reader().QueryRow(`SELECT count(*) FROM podcast_catalog_enrollments`).Scan(&enrolled); err != nil || enrolled != 0 {
		t.Fatalf("an empty subscription list must clear enrollments: %d %v", enrolled, err)
	}
}

func TestEpisodesPageNewestFirstAndLookUpByID(t *testing.T) {
	service, router := newTestService(t)
	seeded := seed(t, service)
	body := call(t, router, "did:plc:viewer", http.MethodGet, "getEpisodes?limit=1&showId="+seeded.Show.ID, "", 200)
	var page struct {
		Episodes []Episode `json:"episodes"`
		Cursor   string    `json:"cursor"`
	}
	if err := json.Unmarshal([]byte(body), &page); err != nil {
		t.Fatal(err)
	}
	if len(page.Episodes) != 1 || page.Episodes[0].Title != "Episode Two" || page.Cursor == "" {
		t.Fatalf("unexpected first page: %s", body)
	}
	body = call(t, router, "did:plc:viewer", http.MethodGet, "getEpisodes?limit=1&showId="+seeded.Show.ID+"&cursor="+page.Cursor, "", 200)
	if !strings.Contains(body, "Episode One") || strings.Contains(body, "Episode Two") {
		t.Fatalf("unexpected second page: %s", body)
	}
	body = call(t, router, "did:plc:viewer", http.MethodGet, "getEpisodes?episodeIds="+page.Episodes[0].ID+"&episodeIds=episode:missing", "", 200)
	if !strings.Contains(body, "Episode Two") {
		t.Fatalf("lookup by id failed: %s", body)
	}
	call(t, router, "", http.MethodGet, "getEpisodes?showId="+seeded.Show.ID, "", 401)
}

func TestRefreshedFeedKeepsCanonicalEpisodeIdentity(t *testing.T) {
	service, _ := newTestService(t)
	first := seed(t, service)
	second := seed(t, service)
	if first.Show.ID != second.Show.ID || first.Episodes[0].ID != second.Episodes[0].ID {
		t.Fatal("re-resolving a feed must keep catalog identities")
	}
	var count int
	if err := service.Database.Reader().QueryRow(`SELECT count(*) FROM podcast_catalog_episodes`).Scan(&count); err != nil || count != 2 {
		t.Fatalf("expected two episodes, got %d (%v)", count, err)
	}
}

func TestPrivateIdentifiersAreViewerBoundAndStripSource(t *testing.T) {
	show, episodes, err := ParseRSS([]byte(fixtureFeed), "https://feeds.example/fixture.xml?token=secret")
	if err != nil {
		t.Fatal(err)
	}
	first := resolveResult{Show: show, Episodes: append([]Episode{}, episodes...)}
	second := resolveResult{Show: show, Episodes: append([]Episode{}, episodes...)}
	privatize("did:plc:one", "https://feeds.example/fixture.xml?token=secret", &first)
	privatize("did:plc:two", "https://feeds.example/fixture.xml?token=secret", &second)
	if first.Show.ID == second.Show.ID || first.Episodes[0].ID == second.Episodes[0].ID {
		t.Fatal("private identifiers must differ across viewers")
	}
	if first.Show.FeedURL != nil || !strings.HasPrefix(first.Show.ID, privatePrefix) || stringPtr(first.Episodes[0].Visibility) != "private" {
		t.Fatalf("private show leaked its source: %+v", first.Show)
	}
}

func TestClipSourceRejectsUnboundedRanges(t *testing.T) {
	_, router := newTestService(t)
	for _, query := range []string{
		"url=https://cdn.example/a.mp3&startSeconds=0&endSeconds=601&durationSeconds=900",
		"url=https://cdn.example/a.mp3&startSeconds=20&endSeconds=10&durationSeconds=900",
		"url=http://cdn.example/a.mp3&startSeconds=0&endSeconds=10&durationSeconds=900",
		"url=https://cdn.example/a.mp3&startSeconds=0&endSeconds=10",
		"url=https://cdn.example/a.mp3&startSeconds=NaN&endSeconds=10&durationSeconds=900",
	} {
		call(t, router, "did:plc:viewer", http.MethodGet, "getClipSource?"+query, "", 400)
	}
}

func TestPublicClipRequiresAudioBlobAndOwnPost(t *testing.T) {
	record := map[string]any{
		"$type": ClipCollection, "title": "A Moment", "createdAt": "2026-12-01T00:00:00Z", "startMs": 1000.0, "endMs": 31000.0,
		"show":    map[string]any{"title": "Fixture Radio", "artworkUrl": "https://cdn.example/show.jpg"},
		"episode": map[string]any{"title": "Episode One"},
		"audio":   map[string]any{"$type": "blob", "ref": map[string]any{"$link": "bafyclip"}, "mimeType": "audio/mp4", "size": 1000.0},
		"postUri": "at://did:plc:other/app.bsky.feed.post/abc",
	}
	clip, ok := decodePublicClip("at://did:plc:author/"+ClipCollection+"/one", "did:plc:author", record, "https://pds.example")
	if !ok || clip.PostURI != nil || !strings.Contains(clip.AudioURL, "cid=bafyclip") || clip.ArtworkURL == nil {
		t.Fatalf("unexpected clip: %+v %v", clip, ok)
	}
	delete(record, "audio")
	if _, ok := decodePublicClip("at://did:plc:author/"+ClipCollection+"/one", "did:plc:author", record, "https://pds.example"); ok {
		t.Fatal("a clip without audio must not render")
	}
}

func TestVerifySchemaDetectsMissingTables(t *testing.T) {
	db, err := sqlitedb.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if VerifySchema(t.Context(), db) == nil {
		t.Fatal("missing tables must fail verification")
	}
	if err := Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	if err := VerifySchema(t.Context(), db); err != nil {
		t.Fatal(err)
	}
}

func TestDirectoryQueryRejectsURLsAndSecrets(t *testing.T) {
	scope := "directory"
	for _, query := range []string{"https://feeds.example/x", "token: abc", "someone@example.com"} {
		if _, err := ValidateDirectoryQuery(SearchRequest{Query: query, Scope: &scope}); err == nil {
			t.Errorf("directory accepted %q", query)
		}
	}
	if _, err := ValidateDirectoryQuery(SearchRequest{Query: "history podcasts", Scope: &scope}); err != nil {
		t.Fatal(err)
	}
}

func TestCatalogDeadlineResponse(t *testing.T) {
	_, router := newTestService(t)
	for method, body := range map[string]string{"putSubscriptions": `{"subscriptions":[]}`, "resolveShow": `{"url":"https://feeds.example/rss"}`} {
		ctx, cancel := context.WithDeadline(t.Context(), time.Now().Add(-time.Minute))
		req := httptest.NewRequestWithContext(reqctx.WithAuth(ctx, &reqctx.Auth{DID: "did:plc:listener"}), "POST", rpcPrefix+method, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		cancel()
		if w.Code != http.StatusGatewayTimeout || !strings.Contains(w.Body.String(), "UpstreamTimeout") {
			t.Fatalf("%s: %d %s", method, w.Code, w.Body.String())
		}
	}
}
