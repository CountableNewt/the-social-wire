package reader

import (
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/publications"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

func TestListShareURLAndBoundCursor(t *testing.T) {
	id, ok := parseListURI("https://standard-reader.app/l/did%3Aplc%3Aauthor/news?view=compact#feed", true)
	if !ok || id.String() != "at://did:plc:author/app.standard-reader.list/news" {
		t.Fatalf("share identity: %+v", id)
	}
	for _, input := range []string{"https://standard-reader.app@example.org/l/did:plc:author/news",
		"https://standard-reader.app/l/did:plc:author/a%2Fb", "at://did:plc:author/app.standard-reader.list/.."} {
		if _, ok := parseListURI(input, true); ok {
			t.Fatalf("invalid share URL accepted: %s", input)
		}
	}
	list, valid := decodeList(id, map[string]any{
		"name": "News", "createdAt": "2026-01-01T00:00:00Z", "publications": []any{testPub, testPub},
		"users": []any{"did:plc:another"},
	}, testViewer, true)
	if !valid || list.Owned || !list.Saved || len(list.Publications) != 1 || len(list.Users) != 1 {
		t.Fatalf("list metadata: %+v", list)
	}
	token := thinstore.EncodeCursor(time.Now(), "entry")
	fingerprint := listFingerprint(testViewer, list, thinstore.FilterAll)
	encoded := encodeListCursor(&token, fingerprint)
	got, err := decodeListCursor(*encoded, fingerprint)
	if err != nil || got == nil || *got != token {
		t.Fatalf("cursor round trip: %v %v", got, err)
	}
	for _, other := range []string{listFingerprint(testViewer, list, thinstore.FilterRead), listFingerprint("did:plc:another", list, thinstore.FilterAll)} {
		if _, err := decodeListCursor(*encoded, other); err == nil {
			t.Fatal("cursor accepted under different viewer or filter")
		}
	}
}

func TestListEnrichmentStaysRequestScoped(t *testing.T) {
	metadata := []standardList{{Publications: []string{testPub}, PublicationDetails: []listPublication{}}}
	sidebar := &publications.Sidebar{AllRows: []publications.Row{{PublicationID: testPub, Title: "Private title"}}}
	enriched := enrichListsFromSidebar(metadata, sidebar)
	if len(enriched[0].PublicationDetails) != 1 || enriched[0].PublicationDetails[0].Title != "Private title" || len(metadata[0].PublicationDetails) != 0 {
		t.Fatalf("request enrichment mutated shared PDS metadata: %v, %v", enriched, metadata)
	}
}

func TestListsWithoutPublicationsDoNotNeedSidebarStorage(t *testing.T) {
	service := standardLists{}
	rows := []standardList{{Name: "Authors", Users: []string{testViewer}}}
	if got := service.enrich(t.Context(), testViewer, rows); len(got) != 1 || got[0].Name != "Authors" {
		t.Fatalf("missing public list: %v", got)
	}
}

func TestPublicListMetadataRoutes(t *testing.T) {
	for _, path := range []string{"/v1/lists", "/v1/lists/resolve", "/v1/lists/search", "/v1/lists/refresh"} {
		if !publicListMetadata(path) || !usesPersonalConfiguration(path) || readsProjection(path) {
			t.Fatalf("list metadata must accept scoped enrichment without requiring a reader projection: %s", path)
		}
	}
	if publicListMetadata("/v1/publications/refresh") || publicListMetadata("/v1/appview/bootstrap-stream") {
		t.Fatal("private configuration route skipped its durable marker")
	}
}
