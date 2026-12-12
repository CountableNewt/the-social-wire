package reader

import (
	"strings"
	"testing"
)

func TestContentExpiryTriggerSeeksReadMarksBySubject(t *testing.T) {
	db := testReaderDB(t)
	var trigger string
	if err := db.Reader().QueryRow("SELECT sql FROM sqlite_master WHERE name='pds_content_DELETE'").Scan(&trigger); err != nil {
		t.Fatal(err)
	}
	// SQLite omits trigger subprograms from EXPLAIN QUERY PLAN on DELETE.
	_, query, ok := strings.Cut(trigger, "INSERT INTO read_marks(viewer_did,subject_uri,created_at)")
	if !ok {
		t.Fatal("missing read-mark projection in content expiry trigger")
	}
	query, _, _ = strings.Cut(query, ";")
	rows, err := db.Reader().Query("EXPLAIN QUERY PLAN "+strings.ReplaceAll(query, "OLD.uri", "?"), "expired")
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var plan []string
	for rows.Next() {
		var id, parent, unused int
		var detail string
		if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
			t.Fatal(err)
		}
		plan = append(plan, detail)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	details := strings.Join(plan, "\n")
	if !strings.Contains(details, "SEARCH e USING INDEX appview_pds_exact_read_subject (subject_uri=?)") {
		t.Fatalf("content expiry must seek exact read state by subject:\n%s", details)
	}
}
