package publications

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/personalspace"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

type privateConfigurationRepository struct {
	page  readstate.SpaceJournalPage
	err   error
	calls int
}

func (r *privateConfigurationRepository) ListRecords(context.Context, string, string) (readstate.SpaceJournalPage, error) {
	r.calls++
	return r.page, r.err
}
func (r *privateConfigurationRepository) GetRecord(context.Context, string, string) (*readstate.FetchedRecord, error) {
	return nil, errors.New("unexpected record read")
}
func configurationService(t *testing.T) *Service {
	t.Helper()
	db, err := sqlitedb.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	for _, migrate := range []func(context.Context, *sqlitedb.DB) error{thinstore.Migrate, Migrate} {
		if err := migrate(context.Background(), db); err != nil {
			t.Fatal(err)
		}
	}
	return New(db, nil)
}
func TestPersonalSidebarDoesNotReusePublicCache(t *testing.T) {
	s := configurationService(t)
	ctx := context.Background()
	viewer := "did:plc:viewer"
	sidebar := newSidebar(viewer)
	if err := s.persist(ctx, sidebar); err != nil {
		t.Fatal(err)
	}
	if cached, err := s.Cached(ctx, viewer); err != nil || cached == nil {
		t.Fatalf("legacy PDS cache unavailable: %v", err)
	}
	private := personalspace.WithReader(ctx, viewer, &privateConfigurationRepository{})
	if cached, err := s.Cached(private, viewer); err != nil || cached != nil {
		t.Fatalf("public cache reused in private scope: %+v %v", cached, err)
	}
	sidebar.Storage = "space"
	if err := s.persist(private, sidebar); err != nil {
		t.Fatal(err)
	}
	if cached, err := s.Cached(private, viewer); err != nil || cached == nil || cached.Storage != "space" {
		t.Fatalf("private cache unavailable: %+v %v", cached, err)
	}
	// Even if SQL mode metadata was lost, a private cache needs a fresh credential.
	if cached, err := s.Cached(ctx, viewer); err == nil || cached != nil {
		t.Fatalf("private cache without credential: %+v %v", cached, err)
	}
	foreign := personalspace.WithReader(ctx, "did:plc:other", &privateConfigurationRepository{})
	if cached, err := s.Cached(foreign, viewer); err == nil || cached != nil {
		t.Fatalf("foreign credential accepted: %+v %v", cached, err)
	}
}
func TestMigratedSidebarFailsClosedWithoutCredential(t *testing.T) {
	s := configurationService(t)
	ctx := context.Background()
	viewer := "did:plc:viewer"
	if err := s.persist(ctx, newSidebar(viewer)); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Writer().ExecContext(ctx, "INSERT INTO appview_personal_configuration VALUES(?)", viewer); err != nil {
		t.Fatal(err)
	}
	if cached, err := s.Cached(ctx, viewer); err == nil || cached != nil {
		t.Fatalf("migrated viewer fell back to public cache: %+v %v", cached, err)
	}
}
func TestPersonalSidebarConfigurationNeverReadsPublicRepository(t *testing.T) {
	s := configurationService(t)
	viewer := "did:plc:viewer"
	for _, collection := range []string{atproto.CollectionFolder, atproto.CollectionPublicationPrefs, atproto.CollectionGraphSubscription, atproto.CollectionSkyreaderSubscription} {
		t.Run(collection, func(t *testing.T) {
			value, _ := json.Marshal(map[string]string{"$type": collection, "name": "Private configuration"})
			uri := "at:space/" + viewer + "/app.thesocialwire.personal/self/" + viewer + "/" + collection + "/one"
			repository := &privateConfigurationRepository{page: readstate.SpaceJournalPage{Records: []readstate.FetchedRecord{{URI: uri, CID: "private", JSON: value}}}}
			ctx := personalspace.WithReader(context.Background(), viewer, repository)
			records, err := s.viewerRecords(ctx, viewer, collection)
			if err != nil || len(records) != 1 || records[0].URI != uri || repository.calls != 1 {
				t.Fatalf("private records: %+v %v", records, err)
			}
			// s.repo is nil: any attempt to merge/read a public collection would panic.
			failure := errors.New("private PDS unavailable")
			repository.err = failure
			if records, err := s.viewerRecords(ctx, viewer, collection); !errors.Is(err, failure) || records != nil {
				t.Fatalf("private failure fell back: %+v %v", records, err)
			}
		})
	}
}
func TestPersonalSidebarRejectsIncompletePrivatePagination(t *testing.T) {
	s := configurationService(t)
	viewer := "did:plc:viewer"
	repository := &privateConfigurationRepository{page: readstate.SpaceJournalPage{Cursor: "repeated"}}
	ctx := personalspace.WithReader(context.Background(), viewer, repository)
	if records, err := s.viewerRecords(ctx, viewer, atproto.CollectionFolder); err == nil || records != nil {
		t.Fatalf("partial pagination accepted: %+v %v", records, err)
	}
}
