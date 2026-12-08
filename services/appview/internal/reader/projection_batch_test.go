package reader

import (
	"database/sql"
	"fmt"
	"testing"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
)

func TestInstallProjectionAcrossBatches(t *testing.T) {
	db := testReaderDB(t)
	ctx := t.Context()
	at := "2026-12-04T10:00:00Z"
	const subjects = 3201
	var ops []readstate.Operation
	for i := 0; i < subjects; i++ {
		uri := fmt.Sprintf("at://%s/site.standard.document/article%03d", testAuthor, i)
		ops = append(ops, readstate.NewExactOperation(fmt.Sprintf("read-%d", i), int64(i+1), readstate.StateRead, at, []string{uri}, nil))
	}
	first := ops[0].SubjectURIs[0]
	ops = append(ops, readstate.NewExactOperation("unread", subjects+1, readstate.StateUnread, at, []string{first}, nil))
	projection, err := readstate.NewProjection(ops, subjects+1, readstate.ProjectionSource{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Write(ctx, func(tx *sql.Tx) error {
		return installProjection(ctx, tx, testViewer, "{}", "checkpoint", projection, nil)
	}); err != nil {
		t.Fatal(err)
	}
	var count, readCount, sequence int
	if err := db.Reader().QueryRowContext(ctx, `SELECT count(*),sum(is_read),max(CASE WHEN subject_uri=? THEN sequence END)
		FROM appview_pds_read_state_exact WHERE viewer_did=?`, first, testViewer).Scan(&count, &readCount, &sequence); err != nil {
		t.Fatal(err)
	}
	if count != subjects || readCount != subjects-1 || sequence != subjects+1 {
		t.Fatalf("installed %d subjects, %d read, changed subject at sequence %d", count, readCount, sequence)
	}
}
