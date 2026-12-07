package reader

import (
	"database/sql"
	"strings"
	"testing"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
)

func TestProjectionMarkQueriesSeekIndexedContent(t *testing.T) {
	db := testReaderDB(t)
	for _, boundaries := range []bool{false, true} {
		rows, err := db.Reader().Query("EXPLAIN QUERY PLAN "+projectionMarkInsert(boundaries), testViewer)
		if err != nil {
			t.Fatal(err)
		}
		var details []string
		for rows.Next() {
			var id, parent, unused int
			var detail string
			if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
				t.Fatal(err)
			}
			details = append(details, detail)
		}
		if err := rows.Close(); err != nil {
			t.Fatal(err)
		}
		plan := strings.Join(details, "\n")
		if strings.Contains(plan, "SCAN c ") || !strings.Contains(plan, "SEARCH c USING INDEX") || boundaries && !strings.Contains(plan, "(author_did=? AND publication_site=?)") {
			t.Fatalf("unbounded content access (boundaries=%v):\n%s", boundaries, plan)
		}
	}
}

func TestProjectionOrdersScopedAndAuthorRulesAgainstExactMarks(t *testing.T) {
	db := testReaderDB(t)
	ids := seedItems(t, db)
	missing := "at://did:plc:missing/site.standard.document/unknown"
	at := "2099-01-01T00:00:00Z"
	broad := readstate.Boundary{Scope: readstate.Scope{PublicationID: testAuthor, AuthorDID: testAuthor}, CreatedAt: at}
	target := readstate.Boundary{Scope: readstate.Scope{PublicationID: testPub, AuthorDID: testAuthor, PublicationSiteKeys: []string{testPub}}, CreatedAt: at}
	ops := []readstate.Operation{
		readstate.NewBoundaryOperation("all", 1, readstate.StateRead, at, []readstate.Boundary{broad}),
		readstate.NewBoundaryOperation("site", 2, readstate.StateUnread, at, []readstate.Boundary{target}),
		readstate.NewExactOperation("override", 3, readstate.StateRead, at, []string{ids[2], missing}, nil),
	}
	projection, err := readstate.NewProjection(ops, 3, readstate.ProjectionSource{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Write(t.Context(), func(tx *sql.Tx) error {
		return installProjection(t.Context(), tx, testViewer, "{}", "manifest", projection, nil)
	}); err != nil {
		t.Fatal(err)
	}
	for id, want := range map[string]bool{ids[0]: true, ids[1]: false, ids[2]: true, missing: true} {
		var got bool
		if err := db.Reader().QueryRow("SELECT EXISTS(SELECT 1 FROM read_marks WHERE viewer_did=? AND subject_uri=?)", testViewer, id).Scan(&got); err != nil || got != want {
			t.Fatalf("mark for %q: %v %v", id, got, err)
		}
	}
}
