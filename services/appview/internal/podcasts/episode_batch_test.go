package podcasts

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"math"
	"strings"
	"testing"
)

type countedEpisodeTx struct {
	*sql.Tx
	queries, writes int
}

func (c *countedEpisodeTx) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	c.queries++
	return c.Tx.QueryContext(ctx, query, args...)
}

func (c *countedEpisodeTx) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	c.writes++
	return c.Tx.ExecContext(ctx, query, args...)
}

func batchEpisode(i int) Episode {
	return Episode{ID: fmt.Sprintf("entry-%d", i), Guid: pointer(fmt.Sprintf("guid-%d", i)), Title: "Original", PublishedAt: "2026-01-01T00:00:00Z", AudioURL: "https://example.org/episode.mp3"}
}

func TestEpisodeBatchStatementsAndAliases(t *testing.T) {
	s, _ := newTestService(t)
	show := seed(t, s).Show
	ctx := t.Context()
	episodes := make([]Episode, 500)
	for i := range episodes {
		episodes[i] = batchEpisode(i)
	}
	for pass := range 2 {
		if pass == 1 {
			for i := range episodes {
				episodes[i].ID = "alias-" + episodes[i].ID
				episodes[i].Title = "Refreshed"
			}
		}
		err := s.Database.Write(ctx, func(tx *sql.Tx) error {
			count := &countedEpisodeTx{Tx: tx}
			if err := savePublicEpisodes(ctx, count, show.ID, episodes, s.unixNow(), false); err != nil {
				return err
			}
			if count.queries != 5 || count.writes != 5*(pass+1) {
				t.Errorf("pass %d: %d lookups, %d writes", pass, count.queries, count.writes)
			}
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	for i, item := range episodes {
		if item.ID != batchEpisode(i).ID || item.ShowID != show.ID {
			t.Fatalf("canonical identity lost at %d", i)
		}
	}
	var aliases int
	if err := s.Database.Reader().QueryRowContext(ctx, `SELECT count(*) FROM podcast_catalog_aliases a JOIN podcast_catalog_episodes e ON e.id=a.canonical_id
		WHERE a.entity_kind='episode' AND a.alias='alias-'||e.id AND json_extract(e.episode_json,'$.title')='Refreshed'`).Scan(&aliases); err != nil || aliases != len(episodes) {
		t.Fatalf("aliases=%d err=%v", aliases, err)
	}
}

func TestEpisodeBatchDuplicateGUIDsCarryForwardMetadata(t *testing.T) {
	s, _ := newTestService(t)
	result := seed(t, s)
	first := batchEpisode(1)
	first.SourceURI = pointer("at://did:plc:test/org.atpodcasting.episode/original")
	first.ChapterSourceURL = pointer("https://example.org/chapters")
	first.Chapters = []Chapter{{StartSeconds: 2, Title: "Intro"}}
	next := batchEpisode(1)
	next.ID = "other-source"
	next.ChapterSourceURL = first.ChapterSourceURL
	result.Episodes = []Episode{first, next}
	for len(result.Episodes) < episodeBatchRows {
		result.Episodes = append(result.Episodes, batchEpisode(len(result.Episodes)))
	}
	next.ID = "next-batch"
	next.Title = "Final"
	result.Episodes = append(result.Episodes, next)
	if err := s.savePublicCatalog(t.Context(), &result); err != nil {
		t.Fatal(err)
	}
	for _, index := range []int{1, episodeBatchRows} {
		item := result.Episodes[index]
		if item.ID != first.ID || stringPtr(item.SourceURI) != *first.SourceURI || len(item.Chapters) != 1 || item.Chapters[0].Title != "Intro" {
			t.Fatalf("merge at %d: %+v", index, item)
		}
	}
	raw, err := s.loadEpisode(t.Context(), "other-source")
	if err != nil {
		t.Fatal(err)
	}
	var stored Episode
	if err := json.Unmarshal(raw, &stored); err != nil || stored.ID != first.ID || stored.Title != "Final" {
		t.Fatalf("stored=%+v err=%v", stored, err)
	}
	next.ChapterSourceURL = pointer("https://example.org/changed")
	result.Episodes = []Episode{next}
	if err := s.savePublicCatalog(t.Context(), &result); err != nil {
		t.Fatal(err)
	}
	if len(result.Episodes[0].Chapters) != 0 {
		t.Fatal("reused chapters after source changed")
	}
}

func TestEpisodeBatchSplitsLargeBodiesWithoutGUIDs(t *testing.T) {
	s, _ := newTestService(t)
	show := seed(t, s).Show
	ctx := t.Context()
	items := []Episode{batchEpisode(1), batchEpisode(2)}
	for i := range items {
		items[i].Guid = nil
		items[i].Description = pointer(strings.Repeat("x", episodeBatchBytes/2))
	}
	if err := s.Database.Write(ctx, func(tx *sql.Tx) error {
		count := &countedEpisodeTx{Tx: tx}
		if err := savePublicEpisodes(ctx, count, show.ID, items, s.unixNow(), false); err != nil {
			return err
		}
		if count.queries != 0 || count.writes != 2 {
			t.Errorf("queries=%d writes=%d", count.queries, count.writes)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
}

func TestEpisodeBatchFailureRollsBackEntireShow(t *testing.T) {
	s, _ := newTestService(t)
	result := seed(t, s)
	before := result.Show.Title
	result.Show.Title = "Uncommitted"
	result.Episodes = make([]Episode, episodeBatchRows+1)
	for i := range result.Episodes {
		result.Episodes[i] = batchEpisode(i)
	}
	result.Episodes[episodeBatchRows].DurationSeconds = pointer(math.NaN())
	if err := s.savePublicCatalog(t.Context(), &result); err == nil {
		t.Fatal("invalid episode accepted")
	}
	if show, err := s.CatalogShow(t.Context(), result.Show.ID); err != nil || show.Title != before {
		t.Fatalf("show title=%q err=%v", show.Title, err)
	}
	if _, err := s.loadEpisode(t.Context(), result.Episodes[0].ID); err != sql.ErrNoRows {
		t.Fatalf("expected rollback, got %v", err)
	}
}

func TestNewShowAvoidsRemoteLookupsAcrossBatches(t *testing.T) {
	s, _ := newTestService(t)
	show := seed(t, s).Show
	items := make([]Episode, episodeBatchRows+1)
	for i := range items {
		items[i] = batchEpisode(i)
	}
	items[0].Chapters = []Chapter{{Title: "Intro"}}
	last := &items[episodeBatchRows]
	last.Guid = items[0].Guid
	err := s.Database.Write(t.Context(), func(tx *sql.Tx) error {
		count := &countedEpisodeTx{Tx: tx}
		if err := savePublicEpisodes(t.Context(), count, show.ID, items, s.unixNow(), true); err != nil {
			return err
		}
		if count.queries != 0 || count.writes != 3 {
			t.Fatalf("queries %d, writes %d", count.queries, count.writes)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if last.ID != items[0].ID || len(last.Chapters) != 1 {
		t.Fatal("lost duplicate GUID identity or chapter metadata")
	}
}

func TestLargePodcastNestedText(t *testing.T) {
	s, _ := newTestService(t)
	show := seed(t, s).Show
	var feed strings.Builder
	feed.WriteString("<rss><channel><title>Large <b>Archive</b></title>")
	for i := range 1025 {
		fmt.Fprintf(&feed, `<item><title>Episode <em>%d</em></title><guid>g%d</guid><enclosure url="https://cdn.example/%d.mp3" type="audio/mpeg"/></item>`, i, i, i)
	}
	feed.WriteString("</channel></rss>")
	parsed, items, err := ParseRSS([]byte(feed.String()), *show.FeedURL)
	if err != nil || len(items) != 1025 || parsed.Title != "Large Archive" || items[1024].Title != "Episode 1024" {
		t.Fatalf("parsed %d episodes: %v", len(items), err)
	}
}
