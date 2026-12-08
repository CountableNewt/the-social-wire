package thinstore

import (
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

func TestContentUpsertRefreshesUnchangedArticlesOnlyNearExpiry(t *testing.T) {
	db, err := sqlitedb.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	store := SQLiteIngestStore{DB: db}
	site := "https://example.com/feed"
	start := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	item := func(title string, expires time.Time) IndexedContentItem {
		return IndexedContentItem{
			URI: "https://example.com/post", CID: "rss:test", AuthorDID: "did:web:skyreader.rss",
			Collection: "app.skyreader.feed.entry", PublicationSite: &site,
			CreatedAt: start, IndexedAt: start, ExpiresAt: expires,
			Render: ContentRenderFields{Title: title, PublishedAt: "2026-12-01T00:00:00Z"},
		}
	}
	stored := func() (string, string) {
		var expires, render string
		if err := db.Reader().QueryRowContext(t.Context(), `SELECT expires_at,render_json FROM content_items`).Scan(&expires, &render); err != nil {
			t.Fatal(err)
		}
		return expires, render
	}
	initial := start.Add(30 * 24 * time.Hour)
	if err := store.UpsertContentItem(t.Context(), item("First", initial)); err != nil {
		t.Fatal(err)
	}
	original, _ := stored()

	// A later poll within the refresh window leaves the unchanged row alone.
	if err := store.UpsertContentItem(t.Context(), item("First", initial.Add(6*24*time.Hour))); err != nil {
		t.Fatal(err)
	}
	if expires, _ := stored(); expires != original {
		t.Fatalf("unchanged article was rewritten: expires_at %s, want %s", expires, original)
	}

	// Changed content is written immediately, with the new expiry.
	changedExpiry := initial.Add(24 * time.Hour)
	if err := store.UpsertContentItem(t.Context(), item("Edited", changedExpiry)); err != nil {
		t.Fatal(err)
	}
	expires, render := stored()
	if expires != isoString(changedExpiry) || render == "" || !containsTitle(render, "Edited") {
		t.Fatalf("changed article not written: expires_at %s render %s", expires, render)
	}

	// Once the retained expiry falls far enough behind, the row is refreshed.
	refreshed := changedExpiry.Add(8 * 24 * time.Hour)
	if err := store.UpsertContentItem(t.Context(), item("Edited", refreshed)); err != nil {
		t.Fatal(err)
	}
	if expires, _ := stored(); expires != isoString(refreshed) {
		t.Fatalf("stale expiry not refreshed: expires_at %s, want %s", expires, isoString(refreshed))
	}
}

func containsTitle(render, title string) bool {
	fields, ok := DecodeRenderFields(render)
	return ok && fields.Title == title
}
