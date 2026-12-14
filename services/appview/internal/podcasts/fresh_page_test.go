package podcasts

import (
	"encoding/json"
	"testing"
	"time"
)

func TestResolveFreshPublicPodcastWithoutPublisher(t *testing.T) {
	s, _ := newTestService(t)
	saved := seed(t, s)
	feed := *saved.Show.FeedURL
	// This service has no network fetcher.
	page, err := s.resolve(t.Context(), feed)
	if err != nil || page.Show.ID != saved.Show.ID || len(page.Episodes) != 2 || page.Episodes[0].Title != "Episode Two" || page.Cursor != nil {
		t.Fatalf("unexpected cached page: %+v %v", page, err)
	}
	if _, err = s.resolve(t.Context(), feed+"?token=secret"); err == nil {
		t.Fatal("private feed accepted")
	}
	if _, ok, err := s.freshRSSPage(t.Context(), feed+"2"); err != nil || ok {
		t.Fatal("wrong feed hit", err)
	}
	now := s.now()
	s.Now = func() time.Time { return now.Add(refreshInterval) }
	if _, ok, err := s.freshRSSPage(t.Context(), feed); err != nil || ok {
		t.Fatal("stale hit", err)
	}
	s.Now = func() time.Time { return now }
	if _, err = s.Database.ExecContext(t.Context(), "UPDATE podcast_catalog_shows SET failures=1"); err != nil {
		t.Fatal(err)
	}
	if _, ok, err := s.freshRSSPage(t.Context(), feed); err != nil || ok {
		t.Fatal("failed refresh hit", err)
	}
}

func TestResolvedPageKeepsHistoryAndContinuesAfterCanonicalCursor(t *testing.T) {
	s, router := newTestService(t)
	saved := seed(t, s)
	saved.Episodes = nil
	for i := 0; i < firstPageSize; i++ {
		saved.Episodes = append(saved.Episodes, batchEpisode(i))
	}
	saved.Episodes = append(saved.Episodes, saved.Episodes[0])
	if err := s.savePublicCatalog(t.Context(), &saved); err != nil {
		t.Fatal(err)
	}
	page, err := firstCatalogPage(t.Context(), s.Database.Writer(), saved)
	if err != nil || len(page.Episodes) != firstPageSize || page.Cursor == nil || *page.Cursor != page.Episodes[firstPageSize-1].ID || page.Episodes[0].Title != "Episode Two" {
		t.Fatalf("unexpected page count %d cursor %v err %v", len(page.Episodes), page.Cursor, err)
	}
	raw := call(t, router, "did:plc:viewer", "GET", "getEpisodes?showId="+page.Show.ID+"&cursor="+*page.Cursor, "", 200)
	var next resolveResult
	if err := json.Unmarshal([]byte(raw), &next); err != nil || len(next.Episodes) != 2 {
		t.Fatalf("unexpected second page %s", raw)
	}
}
