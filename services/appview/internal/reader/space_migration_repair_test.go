package reader

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

func TestSpaceBeginUsesExistingFreezeWithOccupiedWriter(t *testing.T) {
	db, err := sqlitedb.Open(filepath.Join(t.TempDir(), "reader.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ctx := t.Context()
	for _, migrate := range []func(context.Context, *sqlitedb.DB) error{thinstore.Migrate, Migrate} {
		if err := migrate(ctx, db); err != nil {
			t.Fatal(err)
		}
	}
	repo := newSpaceReadStateTestRepository()
	s := service{db: db, spaceReader: spaceReadStateTestFactory(t, repo)}
	// Revision zero without an authority row is a valid, fenced export.
	if err := s.beginSpaceReadState(httptest.NewRecorder(), spaceReadStateTestRequest()); err != nil {
		t.Fatal(err)
	}
	for _, installed := range []bool{false, true} {
		if installed {
			_, err := db.Writer().Exec("INSERT INTO appview_pds_read_state_authority(viewer_did,manifest_cid) VALUES(?,?)", testViewer, "committed")
			if err != nil {
				t.Fatal(err)
			}
		}
		conn, err := db.Writer().Conn(ctx)
		if err != nil {
			t.Fatal(err)
		}
		r := spaceReadStateTestRequest()
		deadline, cancel := context.WithTimeout(r.Context(), time.Second)
		response := httptest.NewRecorder()
		err = s.beginSpaceReadState(response, r.WithContext(deadline))
		cancel()
		conn.Close()
		if err != nil || response.Code != http.StatusOK {
			t.Fatalf("already installed %v: %v %d", installed, err, response.Code)
		}
	}
}

func TestDirectSpaceConfirmationVerifiesEntireLegacyBaseline(t *testing.T) {
	for _, tc := range []struct {
		name         string
		stale, extra bool
	}{{"lost receipt", false, false}, {"stale receipt", true, false}, {"extra baseline action", false, true}, {"stale receipt with extra baseline action", true, true}} {
		t.Run(tc.name, func(t *testing.T) {
			db := testReaderDB(t)
			ids := seedItems(t, db)
			at := time.Now().UTC().Truncate(time.Microsecond)
			if err := changeReadMark(t.Context(), db, testViewer, ids[0], at, true); err != nil {
				t.Fatal(err)
			}
			repo := newSpaceReadStateTestRepository()
			s := service{db: db, spaceReader: spaceReadStateTestFactory(t, repo)}
			if tc.stale {
				if err := s.beginSpaceReadState(httptest.NewRecorder(), spaceReadStateTestRequest()); err != nil {
					t.Fatal(err)
				}
				if _, err := db.Writer().Exec("UPDATE appview_pds_read_state_authority SET legacy_revision=legacy_revision+1 WHERE viewer_did=?", testViewer); err != nil {
					t.Fatal(err)
				}
			}
			stamp := thinstore.CursorTimestamp(at)
			ops := []readstate.Operation{readstate.NewExactOperation("exported-row", 1, readstate.StateRead, stamp, []string{ids[0]}, nil)}
			if tc.extra {
				ops = append(ops, readstate.NewExactOperation("extra", 2, readstate.StateRead, stamp, []string{ids[1]}, nil))
			}
			repo.baseline(t, ops, int64(len(ops)), nil)
			err := s.confirmSpaceReadState(httptest.NewRecorder(), spaceReadStateTestRequest())
			if tc.extra {
				if httpx.StatusOf(err) != http.StatusConflict {
					t.Fatalf("extra baseline accepted: %v", err)
				}
			} else if err != nil {
				t.Fatal(err)
			}
			status, err := pdsStatus(t.Context(), db.Reader(), testViewer)
			if err != nil || (status.Authority == readstate.AuthorityPDS) == tc.extra {
				t.Fatalf("authority after confirmation: %+v %v", status, err)
			}
		})
	}
}

func TestSpaceSyncDeadlineIsRetryable(t *testing.T) {
	db := testReaderDB(t)
	repo := newSpaceReadStateTestRepository()
	s := service{db: db, spaceReader: spaceReadStateTestFactory(t, repo)}
	for _, handle := range []httpx.Handler{s.beginSpaceReadState, s.confirmSpaceReadState} {
		r := spaceReadStateTestRequest()
		expired, cancel := context.WithDeadline(r.Context(), time.Now().Add(-time.Second))
		err := handle(httptest.NewRecorder(), r.WithContext(expired))
		cancel()
		var reported *httpx.Error
		if !errors.As(err, &reported) || reported.Status != http.StatusServiceUnavailable || reported.Name != "ReadStateTemporarilyUnavailable" {
			t.Fatalf("unrecognized deadline response: %v", err)
		}
	}
}
