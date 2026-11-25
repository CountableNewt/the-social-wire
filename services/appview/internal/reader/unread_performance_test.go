package reader

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

// A shared RSS author makes accidental author-wide scans visible, while read
// history keeps this representative of counts after months of reading.
func TestUnreadPerformanceBaseline(t *testing.T) {
	db := testReaderDB(t)
	ctx := context.Background()
	var requested []thinstore.PublicationScope
	for p := 0; p < 100; p++ {
		site := fmt.Sprintf("https://feed-%03d.example", p)
		requested = append(requested, thinstore.NewPublicationScope(testViewer, site, testAuthor, nil, nil, []string{site}, nil, time.Now()))
	}
	err := db.Write(ctx, func(tx *sql.Tx) error {
		stmt, err := tx.Prepare(`INSERT INTO content_items(uri,cid,author_did,collection,created_at,indexed_at,publication_site,render_json,expires_at,created_at_us,indexed_at_us) VALUES(?,'cid',?,'site.standard.document',?,?,?,'{"title":"Entry"}',?,?,?)`)
		if err != nil {
			return err
		}
		defer stmt.Close()
		mark, err := tx.Prepare(`INSERT INTO read_marks(viewer_did,subject_uri,created_at) VALUES(?,?,?)`)
		if err != nil {
			return err
		}
		defer mark.Close()
		at := time.Now().Add(-time.Hour).UTC()
		stamp := thinstore.CursorTimestamp(at)
		us := at.UnixMicro()
		expires := thinstore.CursorTimestamp(time.Now().Add(time.Hour))
		for p, scope := range requested {
			for i := 0; i < 550; i++ {
				uri := fmt.Sprintf("at://%s/site.standard.document/%03d-%04d", testAuthor, p, i)
				if _, err := stmt.Exec(uri, testAuthor, stamp, stamp, scope.PublicationID, expires, us, us); err != nil {
					return err
				}
				if i >= 50 {
					if _, err := mark.Exec(testViewer, uri, stamp); err != nil {
						return err
					}
				}
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	for iteration := 0; iteration < 3; iteration++ {
		start := time.Now()
		queries := 0
		err = db.Read(ctx, func(tx *sql.Tx) error {
			counter := &readerQueryCounter{Tx: tx}
			result, err := counts(ctx, counter, testViewer, requested)
			queries = counter.count
			if queries != 2 {
				t.Fatalf("counts queries=%d", queries)
			}
			if err != nil {
				return err
			}
			total := 0
			for _, n := range result {
				total += n
			}
			if total != 5000 || len(result) != 100 {
				return fmt.Errorf("counts=%d publications=%d", total, len(result))
			}
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
		t.Logf("5k unread, 50k read, 100 pubs, shared RSS author: counts queries=%d elapsed=%s", queries, time.Since(start))
	}
}

func TestUnreadPerformanceSnapshotPreservesMatchingAndAuthority(t *testing.T) {
	db := testReaderDB(t)
	seedItems(t, db)
	pub := testPub
	requested := []thinstore.PublicationScope{
		thinstore.NewPublicationScope(testViewer, pub, testAuthor, &pub, nil, nil, nil, time.Now()),
		thinstore.NewPublicationScope(testViewer, "missing", testAuthor, nil, nil, []string{"https://missing.example"}, nil, time.Now()),
	}
	for _, state := range []string{"legacy", "ready", "stale"} {
		if state != "legacy" {
			ready := state == "ready"
			if _, err := db.Writer().Exec(`INSERT INTO appview_pds_read_state_authority(viewer_did,manifest_cid,projection_ready) VALUES(?,'manifest',?) ON CONFLICT(viewer_did) DO UPDATE SET projection_ready=excluded.projection_ready`, testViewer, ready); err != nil {
				t.Fatal(err)
			}
		}
		err := db.Read(t.Context(), func(tx *sql.Tx) error {
			oldAuthority, oldErr := readAuthority(t.Context(), tx, testViewer)
			counter := &readerQueryCounter{Tx: tx}
			got, migrated, err := readerScopeSnapshot(t.Context(), counter, testViewer, requested)
			if counter.count != 1 {
				t.Fatalf("snapshot queries=%d", counter.count)
			}
			if state == "stale" {
				if err == nil || oldErr == nil {
					t.Fatal("stale authority accepted")
				}
				return nil
			}
			if err != nil {
				return err
			}
			if oldErr != nil {
				return oldErr
			}
			if migrated != oldAuthority {
				t.Fatal("authority mismatch")
			}
			oldJSON, err := matches(t.Context(), tx, requested)
			if err != nil {
				return err
			}
			newJSON, err := json.Marshal(got)
			if err != nil {
				return err
			}
			if string(oldJSON) != string(newJSON) {
				t.Fatalf("matching mismatch: %s != %s", oldJSON, newJSON)
			}
			actual, err := countMatchedScopes(t.Context(), counter, testViewer, requested, got, migrated)
			if err != nil {
				return err
			}
			if _, ok := actual["missing"]; !ok || actual["missing"] != 0 {
				t.Fatal("empty scope zero missing")
			}
			if counter.count != 2 {
				t.Fatalf("count snapshot bundle queries=%d", counter.count)
			}
			selected := []feedMatch{}
			for _, scope := range got {
				if scope.PublicationID == pub {
					selected = append(selected, scope)
				}
			}
			if _, err := listMatchedEntries(t.Context(), counter, testViewer, selected, thinstore.FilterAll, nil, 50, false, migrated); err != nil {
				return err
			}
			if counter.count != 3 {
				t.Fatalf("bootstrap reader bundle queries=%d", counter.count)
			}
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
}
