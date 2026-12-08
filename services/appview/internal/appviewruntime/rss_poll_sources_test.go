package appviewruntime

import (
	"encoding/json"
	"reflect"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

func TestRSSPollSelectsOnlySubscribedSources(t *testing.T) {
	db, err := sqlitedb.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := thinstore.Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	for _, viewer := range []string{"did:plc:first", "did:plc:second"} {
		sites, _ := json.Marshal([]string{"https://empty.example/feed", "https://expired.example/feed", "https://backoff.example/feed", ""})
		if _, err := db.ExecContext(t.Context(), `INSERT INTO appview_publication_scopes VALUES(?,?,?,NULL,'[]',?,'[]','["subscribed"]',?)`, viewer, "rss", atproto.RSSAuthorDID, string(sites), now.Add(-time.Hour).Format(time.RFC3339Nano)); err != nil {
			t.Fatal(err)
		}
	}
	store := thinstore.SQLiteIngestStore{DB: db}
	for _, item := range []struct {
		feed    string
		expires time.Time
	}{
		{"https://expired.example/feed", now.Add(-time.Hour)},
		{"https://legacy.example/feed", now.Add(time.Hour)},
		{"https://retired.example/feed", now.Add(-time.Hour)},
	} {
		feed := item.feed
		if err := store.UpsertContentItem(t.Context(), thinstore.IndexedContentItem{URI: feed, CID: "rss:test", AuthorDID: atproto.RSSAuthorDID, Collection: "app.skyreader.feed.entry", PublicationSite: &feed, CreatedAt: now, IndexedAt: now, ExpiresAt: item.expires}); err != nil {
			t.Fatal(err)
		}
	}
	for _, feed := range []string{"https://expired.example/feed", "https://backoff.example/feed"} {
		lastPoll, backoff := now.Add(-2*time.Hour), now.Add(time.Hour)
		meta := thinstore.RssFeedFetchMetadata{NormalizedFeedURL: feed, LastPollAt: &lastPoll}
		if feed == "https://backoff.example/feed" {
			meta.BackoffUntil = &backoff
		}
		if err := store.StoreRssFeedMetadata(t.Context(), meta); err != nil {
			t.Fatal(err)
		}
	}
	// legacy.example has live articles but no subscription; it must not be
	// polled, or its sliding expiry would keep it alive indefinitely.
	want := []string{"https://expired.example/feed", "https://empty.example/feed"}
	for _, limit := range []int{10, 1} {
		got, err := indexedFeeds(t.Context(), db, limit)
		if err != nil {
			t.Fatal(err)
		}
		if expected := want[:min(limit, len(want))]; !reflect.DeepEqual(got, expected) {
			t.Fatalf("limit=%d got=%v want=%v", limit, got, expected)
		}
	}
}
