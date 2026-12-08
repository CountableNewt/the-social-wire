package publications

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/personalspace"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
)

func TestSkyreaderOverlayRetainsPublicListAndEveryPrivateSourceForOwnerOnly(t *testing.T) {
	svc := configurationService(t)
	ctx := context.Background()
	const viewer = "did:plc:viewer"
	const collection = atproto.CollectionSkyreaderSubscription
	const common = "https://publisher.example/feed"
	const secret = "https://personal.example/feed?key=private-test"
	repoURI := "at://" + viewer + "/" + collection + "/same"
	spaceURI := "at:space/" + viewer + "/" + personalspace.SkyreaderSubscriptions + "/self/" + viewer + "/" + collection + "/"
	folder := atproto.RepoRecord{URI: "at://" + viewer + "/" + atproto.CollectionFolder + "/local", Value: map[string]any{"name": "Research"}}
	side := newSidebar(viewer)
	publicRow, _ := rssRow(atproto.RepoRecord{URI: repoURI, Value: map[string]any{"feedUrl": common, "title": "Public title", "category": "Public"}}, side.RefreshedAt)
	assembleSidebar(side, map[string]Row{publicRow.PublicationID: publicRow}, map[string]bool{publicRow.PublicationID: true}, []atproto.RepoRecord{folder}, nil)
	if err := svc.persist(ctx, side); err != nil {
		t.Fatal(err)
	}
	record := func(key, url string) readstate.FetchedRecord {
		raw, _ := json.Marshal(map[string]any{"$type": collection, "feedUrl": url, "category": "Research", "title": key})
		return readstate.FetchedRecord{URI: spaceURI + key, CID: "p" + key, JSON: raw}
	}
	provider := &privateConfigurationRepository{page: readstate.SpaceJournalPage{Records: []readstate.FetchedRecord{record("same", common), record("only", secret)}}}
	granted := personalspace.WithSkyreaderReader(ctx, viewer, provider)
	got, err := svc.Cached(granted, viewer)
	if err != nil || len(got.AllRows) != 2 || len(got.SkyreaderLists) != 1 || len(got.SkyreaderLists[0].Categories) != 2 {
		t.Fatalf("unexpected visible list: %+v %v", got, err)
	}
	if len(got.FolderSections) != 1 || len(got.FolderSections[0].Publications) != 1 || len(got.Prefs) != 0 {
		t.Fatalf("category mapping changed folders or persisted preference: %+v", got)
	}
	for _, r := range got.AllRows {
		if r.PublicationID == publicRow.PublicationID && (r.Title != "Public title" || r.SubscriptionPublicationID != repoURI || !slices.Contains(r.SubscriptionRecordURIs, spaceURI+"same")) {
			t.Fatalf("duplicate source lost: %+v", r)
		}
	}
	if _, err = svc.Cached(granted, viewer); err != nil || provider.calls != 1 {
		t.Fatalf("read count %d error %v", provider.calls, err)
	}
	for _, without := range []context.Context{ctx, personalspace.WithSkyreaderReader(ctx, "did:plc:other", provider)} {
		got, err := svc.Cached(without, viewer)
		if err != nil || len(got.AllRows) != 1 || len(got.SkyreaderLists[0].Categories) != 1 {
			t.Fatalf("scope leak: %+v %v", got, err)
		}
	}
	var encoded string
	if err := svc.db.Reader().QueryRow("SELECT json_body FROM sidebar_projection_cache WHERE viewer_did=?", viewer).Scan(&encoded); err != nil || strings.Contains(encoded, "personal.example") || strings.Contains(encoded, "private-test") || strings.Contains(encoded, spaceURI) {
		t.Fatal("external membership entered cache", err)
	}
	var count int
	if err := svc.db.Reader().QueryRow("SELECT count(*) FROM appview_publication_scopes WHERE viewer_did=?", viewer).Scan(&count); err != nil || count != 1 {
		t.Fatal("external membership entered feed scopes", count, err)
	}
	fault := errors.New("private source denial")
	provider.err = fault
	if _, err := svc.Cached(personalspace.WithSkyreaderReader(ctx, viewer, provider), viewer); !errors.Is(err, fault) {
		t.Fatal("authorization failure suppressed", err)
	}
}

type emptySkyreader struct {
	privateConfigurationRepository
	present bool
}

func (r *emptySkyreader) ListedRepository() bool { return r.present }
func TestEmptySkyreaderListRequiresAnExistingAuthorizedRepository(t *testing.T) {
	const viewer = "did:plc:viewer"
	for _, exists := range []bool{false, true} {
		ctx := personalspace.WithSkyreaderReader(t.Context(), viewer, &emptySkyreader{present: exists})
		s, err := withSkyreader(ctx, newSidebar(viewer))
		if err != nil || (len(s.SkyreaderLists) == 1) != exists {
			t.Fatal(exists, s.SkyreaderLists, err)
		}
		if exists && (s.SkyreaderLists[0].PublicationIDs == nil || s.SkyreaderLists[0].Categories == nil) {
			t.Fatal("empty arrays must be encoded")
		}
	}
}
