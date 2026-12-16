package reader

import (
	"database/sql"
	"fmt"
	"net/http/httptest"
	"testing"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
)

func TestSpaceAppendLeavesExistingHistoryUntouched(t *testing.T) {
	db := testReaderDB(t)
	ids := seedItems(t, db)
	repo := newSpaceReadStateTestRepository()
	at := "2026-12-04T10:00:00Z"
	repo.baseline(t, []readstate.Operation{readstate.NewExactOperation("original", 1, readstate.StateRead, at, ids[:2], nil)}, 1, nil)
	s := service{db: db, spaceReader: spaceReadStateTestFactory(t, repo)}
	confirm := func() {
		t.Helper()
		if err := s.confirmSpaceReadState(httptest.NewRecorder(), spaceReadStateTestRequest()); err != nil {
			t.Fatal(err)
		}
	}
	confirm()
	if _, err := db.Writer().Exec(`CREATE TRIGGER forbid_rebuild BEFORE DELETE ON appview_pds_read_state_exact
 BEGIN SELECT RAISE(ABORT,'rebuilt exact history'); END`); err != nil {
		t.Fatal(err)
	}
	repo.unread(t, ids[0], at)
	confirm()
	var remaining string
	if err := db.Reader().QueryRow("SELECT subject_uri FROM read_marks WHERE viewer_did=?", testViewer).Scan(&remaining); err != nil || remaining != ids[1] {
		t.Fatalf("remaining %s: %v", remaining, err)
	}
}

func TestExactAppendBatchesAndLastActionWins(t *testing.T) {
	db := testReaderDB(t)
	at := "2026-12-04T10:00:00Z"
	var ids []string
	for i := 0; i < 1025; i++ {
		ids = append(ids, fmt.Sprintf("at://article/%d", i))
	}
	ops := []readstate.Operation{readstate.NewExactOperation("read", 1, readstate.StateRead, at, ids, nil), readstate.NewExactOperation("undo", 2, readstate.StateUnread, at, ids[:1], nil)}
	if err := db.Write(t.Context(), func(tx *sql.Tx) error { return installExactAppend(t.Context(), tx, testViewer, "{}", "digest", ops) }); err != nil {
		t.Fatal(err)
	}
	var n, undo int
	if err := db.Reader().QueryRow("SELECT count(*),sum(subject_uri=?) FROM read_marks WHERE viewer_did=?", ids[0], testViewer).Scan(&n, &undo); err != nil || n != 1024 || undo != 0 {
		t.Fatalf("count=%d undo=%d err=%v", n, undo, err)
	}
}

func TestProjectionDropsOnlyFullySupersededBoundaries(t *testing.T) {
	db := testReaderDB(t)
	ids := seedItems(t, db)
	at := "2099-01-01T00:00:00Z"
	scope := readstate.Scope{PublicationID: testAuthor, AuthorDID: testAuthor}
	wide := readstate.Boundary{Scope: scope, CreatedAt: at}
	narrow := readstate.Boundary{Scope: scope, CreatedAt: at, EntryID: &ids[1]}
	var ops []readstate.Operation
	for i := int64(1); i <= 1000; i++ {
		ops = append(ops, readstate.NewBoundaryOperation(fmt.Sprintf("all-%d", i), i, readstate.StateRead, at, []readstate.Boundary{wide}))
	}
	ops = append(ops, readstate.NewBoundaryOperation("partial", 1001, readstate.StateUnread, at, []readstate.Boundary{narrow}))
	p, err := readstate.NewProjection(ops, 1001, readstate.ProjectionSource{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Write(t.Context(), func(tx *sql.Tx) error { return installProjection(t.Context(), tx, testViewer, "{}", "digest", p, nil) }); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := db.Reader().QueryRow("SELECT count(*) FROM appview_pds_read_state_boundaries WHERE viewer_did=?", testViewer).Scan(&n); err != nil || n != 2 {
		t.Fatalf("retained %d rules: %v", n, err)
	}
}

func TestLateSpaceActionRequiresRebuild(t *testing.T) {
	repo := newSpaceReadStateTestRepository()
	repo.baseline(t, nil, 0, nil)
	repo.unread(t, "at://article/a", "2026-12-04T10:00:00Z")
	journal, err := readstate.LoadSpaceJournal(t.Context(), repo.scope, repo, readstate.LoadLimits{})
	if err != nil {
		t.Fatal(err)
	}
	known := map[string]string{}
	for _, ref := range journal.CommitReferences {
		known[ref.URI] = ref.CID
	}
	digest, err := readstate.SpaceJournalCommitDigest(journal.CommitReferences)
	if err != nil {
		t.Fatal(err)
	}
	current := readstate.Status{Storage: "space", ProjectionReady: true, ManifestCID: &digest}
	late := readstate.NewExactOperation("late", 1, readstate.StateRead, "2026-12-04T09:00:00Z", []string{"at://article/a"}, nil)
	journal.CommitReferences = append(journal.CommitReferences, readstate.Reference{URI: "late"})
	journal.Actions = append([]readstate.SpaceJournalAction{{Parts: []readstate.Operation{late}}}, journal.Actions...)
	journal.Projection.Operations = append([]readstate.Operation{late}, journal.Projection.Operations...)
	if ops := exactAppend(repo.scope, journal, known, current); ops != nil {
		t.Fatal("out-of-order insert treated as append")
	}
}
