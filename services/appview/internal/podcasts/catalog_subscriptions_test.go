package podcasts

import (
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"testing"
	"time"
)

func TestSubscriptionBatchResolvesAliasesInRequestOrder(t *testing.T) {
	service, router := newTestService(t)
	db := service.Database.Writer()
	_, err := db.Exec(`INSERT INTO podcast_catalog_shows(id,source_kind,feed_url,source_uri,show_json,updated_at) VALUES
		('a','rss','https://feeds.example/a',NULL,'{"id":"a","title":"A","sourceKind":"rss"}',0),
		('b','atproto',NULL,'at://did:plc:host/show/b','{"id":"b","title":"B","sourceKind":"atproto"}',0),
		('c','rss','https://feeds.example/c',NULL,'{"id":"c","title":"C","sourceKind":"rss"}',0)`)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(`INSERT INTO podcast_catalog_aliases(alias,canonical_id,entity_kind) VALUES
		('old-c','c','show'),('old-a','a','show'),('episode','a','episode'),('gone','deleted','show')`)
	if err != nil {
		t.Fatal(err)
	}
	const viewer = "did:plc:listener"
	const other = "did:plc:other"
	for _, did := range []string{viewer, other} {
		call(t, router, did, http.MethodPost, "putSubscriptions", `{"subscriptions":[{"showId":"a"},{"showId":"b"}]}`, 200)
	}
	service.Now = func() time.Time { return time.Unix(1800000000, 0) }
	body := call(t, router, viewer, http.MethodPost, "putSubscriptions", `{"subscriptions":[
		{"showId":" old-c "},{"showId":"missing"},{"showId":"https://feeds.example/a"},
		{"showId":"episode"},{"showId":"at://did:plc:host/show/b"},{"showId":"c"},
		{"showId":"old-a"},{"showId":"gone"},{"showId":"missing"}]}`, 200)
	var result struct {
		Shows   []Show   `json:"shows"`
		Missing []string `json:"missing"`
	}
	if err := json.Unmarshal([]byte(body), &result); err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, show := range result.Shows {
		ids = append(ids, show.ID)
	}
	if !slices.Equal(ids, []string{"c", "a", "b"}) || !slices.Equal(result.Missing, []string{"missing", "episode", "gone", "missing"}) {
		t.Fatalf("unexpected response %s", body)
	}
	var fresh int
	if err := db.QueryRow(`SELECT count(*) FROM podcast_catalog_enrollments WHERE viewer_did=? AND updated_at=?`, viewer, service.unixNow()).Scan(&fresh); err != nil || fresh != 3 {
		t.Fatalf("expected three updated enrollments, got %d (%v)", fresh, err)
	}
	call(t, router, viewer, http.MethodPost, "putSubscriptions", `{"subscriptions":[{"showId":"old-c"}]}`, 200)
	call(t, router, viewer, http.MethodPost, "putSubscriptions", `{"subscriptions":[{"showId":"a"},{"showId":" private-podcast:show:x"}]}`, 400)
	for did, want := range map[string]string{viewer: "c", other: "a,b"} {
		var got string
		if err := db.QueryRow(`SELECT group_concat(show_id) FROM (SELECT show_id FROM podcast_catalog_enrollments WHERE viewer_did=? ORDER BY show_id)`, did).Scan(&got); err != nil || got != want {
			t.Fatalf("enrollments for %s = %q, want %q (%v)", did, got, want, err)
		}
	}
}

func TestSubscriptionBatchMaximumAndRollback(t *testing.T) {
	service, router := newTestService(t)
	db := service.Database.Writer()
	_, err := db.Exec(`WITH RECURSIVE items(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM items WHERE n<?)
		INSERT INTO podcast_catalog_shows(id,source_kind,show_json,updated_at)
		SELECT 'show-'||n,'rss',json_object('id','show-'||n,'title','Test','sourceKind','rss'),0 FROM items`, maxSubscriptions)
	if err != nil {
		t.Fatal(err)
	}
	const viewer = "did:plc:listener"
	input := make([]subscriptionInput, maxSubscriptions+1)
	for i := range input {
		input[i].ShowID = fmt.Sprintf("show-%d", i+1)
	}
	put := func(count, status int) string {
		t.Helper()
		payload, err := json.Marshal(map[string]any{"subscriptions": input[:count]})
		if err != nil {
			t.Fatal(err)
		}
		return call(t, router, viewer, http.MethodPost, "putSubscriptions", string(payload), status)
	}
	put(maxSubscriptions+1, 400)
	body := put(maxSubscriptions, 200)
	var result struct {
		Shows []Show `json:"shows"`
	}
	if err := json.Unmarshal([]byte(body), &result); err != nil || len(result.Shows) != maxSubscriptions {
		t.Fatalf("got %d shows (%v)", len(result.Shows), err)
	}
	for i, show := range result.Shows {
		if show.ID != input[i].ShowID {
			t.Fatalf("show %d = %s, want %s", i, show.ID, input[i].ShowID)
		}
	}
	if _, err := db.Exec(`CREATE TRIGGER block_replacement BEFORE DELETE ON podcast_catalog_enrollments BEGIN SELECT RAISE(ABORT,'blocked'); END`); err != nil {
		t.Fatal(err)
	}
	initial := service.unixNow()
	service.Now = func() time.Time { return time.Unix(1800000000, 0) }
	put(1, 500)
	var unchanged int
	if err := db.QueryRow(`SELECT count(*) FROM podcast_catalog_enrollments WHERE updated_at=?`, initial).Scan(&unchanged); err != nil || unchanged != maxSubscriptions {
		t.Fatalf("failed replacement must roll back updates and deletes, got %d unchanged (%v)", unchanged, err)
	}
}

func TestSubscriptionSnapshotSkipsWriterAndRenewsStaleEnrollments(t *testing.T) {
	service, router := newTestService(t)
	db := service.Database.Writer()
	const viewer = "did:plc:listener"
	const other = "did:plc:other"
	const empty = `{"subscriptions":[]}`
	const unknown = `{"subscriptions":[{"showId":"missing"}]}`
	const first = `{"subscriptions":[{"showId":"a"}]}`
	const second = `{"subscriptions":[{"showId":"b"}]}`
	const duplicate = `{"subscriptions":[{"showId":"alias-a"},{"showId":"missing"},{"showId":"a"}]}`
	put := func(did, input string) string {
		t.Helper()
		return call(t, router, did, http.MethodPost, "putSubscriptions", input, 200)
	}
	exec := func(query string) {
		t.Helper()
		if _, err := db.Exec(query); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO podcast_catalog_shows(id,source_kind,show_json,updated_at) VALUES
		('a','rss','{"id":"a","title":"A","sourceKind":"rss"}',0),('b','rss','{"id":"b","title":"B","sourceKind":"rss"}',0)`)
	exec(`INSERT INTO podcast_catalog_aliases VALUES('alias-a','a','show')`)
	put(viewer, first)
	initial := service.now()
	service.Now = func() time.Time { return initial.Add(time.Hour) }
	// OpenMemory shares a single connection. Any mutation, even an UPDATE
	// or DELETE matching zero rows, will fail on this connection.
	exec("PRAGMA query_only = ON")
	put(other, empty)
	put(other, unknown)
	body := put(viewer, duplicate)
	var result struct {
		Shows   []Show   `json:"shows"`
		Missing []string `json:"missing"`
	}
	if err := json.Unmarshal([]byte(body), &result); err != nil || len(result.Shows) != 1 || result.Shows[0].ID != "a" || !slices.Equal(result.Missing, []string{"missing"}) {
		t.Fatalf("unexpected snapshot %s (%v)", body, err)
	}
	exec("PRAGMA query_only = OFF")
	service.Now = func() time.Time { return initial.Add(25 * time.Hour) }
	put(viewer, first)
	var renewed float64
	if err := db.QueryRow(`SELECT updated_at FROM podcast_catalog_enrollments WHERE viewer_did=? AND show_id='a'`, viewer).Scan(&renewed); err != nil || renewed != service.unixNow() {
		t.Fatalf("timestamp = %f (%v)", renewed, err)
	}
	put(viewer, second)
	var id string
	if err := db.QueryRow(`SELECT group_concat(show_id) FROM podcast_catalog_enrollments WHERE viewer_did=?`, viewer).Scan(&id); err != nil || id != "b" {
		t.Fatalf("equal-size replacement = %q (%v)", id, err)
	}
	for _, input := range []string{empty, unknown} {
		put(viewer, first)
		put(viewer, input)
		var count int
		if err := db.QueryRow(`SELECT count(*) FROM podcast_catalog_enrollments WHERE viewer_did=?`, viewer).Scan(&count); err != nil || count != 0 {
			t.Fatalf("expected removal, got %d (%v)", count, err)
		}
	}
}
