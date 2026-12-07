package reader

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

func TestLegacyFloorWithoutSidebarScope(t *testing.T) {
	db := testReaderDB(t)
	ctx := context.Background()
	feed := "https://news.example/feed?lang=en"
	rss := atproto.RSSPublicationPrefix + atproto.EncodeBase64URL([]byte(feed))
	at := "2026-12-01T00:00:00.000000Z"
	setFloor := func(id string) {
		t.Helper()
		_, err := db.Writer().Exec(`INSERT INTO appview_publication_read_floors(viewer_did,publication_id,read_floor_at,generation,updated_at,read_floor_at_us) VALUES(?,?,?,1,?,1796083200000000)`, testViewer, id, at, at)
		if err != nil {
			t.Fatal(err)
		}
	}
	setFloor(rss)
	setFloor(testAuthor)
	rows, err := legacyRows(ctx, db.Reader(), testViewer, 100, 0)
	if err != nil || len(rows) != 2 {
		t.Fatalf("export: %v %v", rows, err)
	}
	if a := rows[0].Boundary.Scope; a.PublicationID != testAuthor || a.AuthorDID != testAuthor || len(a.PublicationSiteKeys) != 0 {
		t.Fatalf("author scope: %+v", a)
	}
	if a := rows[1].Boundary.Scope; a.PublicationID != rss || a.AuthorDID != atproto.RSSAuthorDID || !slices.Equal(a.PublicationSiteKeys, thinstore.PublicationSiteKeys(nil, nil, []string{feed})) {
		t.Fatalf("RSS scope: %+v", a)
	}
	if _, err := db.Writer().Exec(`INSERT INTO appview_publication_scopes VALUES(?,?,?,NULL,'[]','[]','["https://test.example"]','[]',?)`, testViewer, "another", testAuthor, at); err != nil {
		t.Fatal(err)
	}
	// A newer site checkpoint overlaps the earlier author-wide checkpoint.
	setFloor("another")
	if _, err := db.Writer().Exec(`UPDATE appview_publication_read_floors SET read_floor_at='2026-12-03T00:00:00.000000Z' WHERE publication_id='another'`); err != nil {
		t.Fatal(err)
	}
	rows, err = legacyRows(ctx, db.Reader(), testViewer, 100, 0)
	if err != nil {
		t.Fatal(err)
	}
	ops, err := readstate.PlanMigration(rows, "checkpoint")
	if err != nil {
		t.Fatal(err)
	}
	projection, err := readstate.NewProjection(ops, int64(len(ops)), readstate.ProjectionSource{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Read(ctx, func(tx *sql.Tx) error { return verifyLegacyParity(ctx, tx, testViewer, projection, false) }); err != nil {
		t.Fatal(err)
	}
	site := "https://test.example"
	subject := readstate.Subject{URI: "at://" + testAuthor + "/site.standard.document/sample", AuthorDID: testAuthor, PublicationSite: &site, CreatedAt: time.Date(2026, 12, 2, 0, 0, 0, 0, time.UTC)}
	if !projection.Resolve(subject).IsRead {
		t.Fatal("newer matching checkpoint was lost")
	}
	subject.PublicationSite = nil
	if projection.Resolve(subject).IsRead {
		t.Fatal("site checkpoint leaked to unrelated articles")
	}
	setFloor("at://did:plc:publisher/site.standard.publication/news")
	_, err = legacyRows(ctx, db.Reader(), testViewer, 100, 0)
	var failure *httpx.Error
	if !errors.As(err, &failure) || failure.Name != "ReadStateLegacyScopeUnavailable" {
		t.Fatalf("ambiguous historical aliases: %v", err)
	}

	for _, kind := range []string{"subscribed", "following"} {
		if _, err := db.Writer().Exec("INSERT INTO appview_viewer_feeds VALUES(?,?, '',?)", testViewer, kind, at); err != nil {
			t.Fatal(err)
		}
	}
	if err := db.Read(ctx, func(tx *sql.Tx) error { return verifyLegacyParity(ctx, tx, testViewer, &readstate.Projection{}, false) }); err != nil {
		t.Fatalf("obsolete floors blocked confirmation: %v", err)
	}
	for kind, id := range map[string]string{"subscribed": rss, "following": testAuthor} {
		if _, err := db.Writer().Exec("INSERT INTO appview_feed_publications(viewer_did,feed_kind,feed_id,publication_id) VALUES(?,?,'',?)", testViewer, kind, id); err != nil {
			t.Fatal(err)
		}
	}
	rows, err = legacyRows(ctx, db.Reader(), testViewer, 100, 0)
	if err != nil || len(rows) != 2 || rows[0].Boundary.Scope.PublicationID != testAuthor || rows[1].Boundary.Scope.PublicationID != rss {
		t.Fatalf("expected only subscribed and following floors: %v %v", rows, err)
	}
}
