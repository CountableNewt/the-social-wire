package articles

import (
	"context"
	"errors"
	"testing"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
)

func TestVerifiedArticleRequiresDeclaredPublicationURL(t *testing.T) {
	const article = "https://publisher.example/story"
	const did = "did:plc:publisher"
	const document = "at://" + did + "/site.standard.document/story"
	const publication = "at://" + did + "/site.standard.publication/blog"
	const alias = "https://pckt.blog/b/publisher/story"
	calls := 0
	recordCalls := 0
	service := &resolver{
		page: func(_ context.Context, target string) ([]byte, string, error) {
			calls++
			return []byte(`<html><head><meta property="at:canonical" content="` + document + `">
				<link rel="alternate" href="` + alias + `">
				<link rel="alternate" type="application/json+oembed" href="https://pckt.blog/oembed?url=https%3A%2F%2Fpublisher.example%2Fstory"></head></html>`), target, nil
		},
		record: func(_ context.Context, subject atproto.ATURI) (*atproto.RepoRecord, error) {
			recordCalls++
			record := &atproto.RepoRecord{URI: subject.String(), Value: map[string]any{"$type": subject.Collection}}
			if subject.Collection == "site.standard.document" {
				record.Value["site"] = publication
				record.Value["title"] = "Story"
				record.Value["path"] = "/story"
			} else {
				record.Value["url"] = "https://publisher.example"
				record.Value["name"] = "Publisher"
			}
			return record, nil
		},
		permits: make(chan struct{}, 1), cache: make(map[string]cachedEmbed),
	}
	result, err := service.resolve(t.Context(), article+"#section")
	if err != nil || result.ArticleURL != article || result.DocumentURI != document || result.PublicationURI != publication {
		t.Fatalf("unexpected resolution: %+v, %v", result, err)
	}
	if _, err := service.resolve(t.Context(), article); err != nil || calls != 1 {
		t.Fatalf("verified result was not cached: calls=%d err=%v", calls, err)
	}
	if result, err := service.resolve(t.Context(), alias); err != nil || result.ArticleURL != article || calls != 3 {
		t.Fatalf("failed to verify hosted alias: %+v, calls=%d err=%v", result, calls, err)
	}
	// The publisher page fetched during alias verification can also serve
	// the canonical article without another network request.
	delete(service.cache, article)
	delete(service.cache, alias)
	if _, err := service.resolve(t.Context(), alias); err != nil {
		t.Fatal(err)
	}
	warmCalls := calls
	if _, err := service.resolve(t.Context(), article); err != nil || calls != warmCalls {
		t.Fatalf("canonical lookup did not reuse verified alias: calls=%d err=%v", calls, err)
	}
	originalPage := service.page
	service.page = func(ctx context.Context, target string) ([]byte, string, error) {
		body, _, err := originalPage(ctx, target)
		return body, article, err
	}
	warmRecordCalls := recordCalls
	if got, err := service.resolve(t.Context(), "https://short.example/warm"); err != nil || got.ArticleURL != article || recordCalls != warmRecordCalls {
		t.Fatalf("canonical redirect did not reuse verified document: calls=%d err=%v", recordCalls, err)
	}
	clear(service.cache)
	service.page = func(ctx context.Context, target string) ([]byte, string, error) {
		if target == article {
			return []byte("<head></head>"), target, nil
		}
		return originalPage(ctx, target)
	}
	if _, err := service.resolve(t.Context(), alias); !errors.Is(err, missingArticle) {
		t.Fatalf("accepted alias without canonical backlink: %v", err)
	}
	if _, err := service.resolve(t.Context(), "https://other.example/story"); !errors.Is(err, missingArticle) {
		t.Fatalf("unrelated page accepted: %v", err)
	}
	const short = "https://short.example/r"
	for _, tc := range []struct {
		name, sharedDestination, publisherDestination string
		wantVerified                                  bool
	}{
		{"short link ends at article", article, article, true},
		{"publisher redirects to shared link", short, short, true},
		{"both links redirect to same document", alias, alias, true},
		{"unrelated redirect cannot authorize an alias", short, "https://unrelated.example/story", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			clear(service.cache)
			service.page = func(ctx context.Context, target string) ([]byte, string, error) {
				body, _, err := originalPage(ctx, target)
				if target == article {
					return body, tc.publisherDestination, err
				}
				return body, tc.sharedDestination, err
			}
			got, err := service.resolve(t.Context(), short)
			if tc.wantVerified {
				if err != nil || got.ArticleURL != article {
					t.Fatalf("unexpected redirect resolution: %+v, %v", got, err)
				}
			} else if !errors.Is(err, missingArticle) {
				t.Fatalf("unexpected redirect verification: %+v, %v", got, err)
			}
		})
	}
}

func TestCanonicalRecordMustBeInExplicitHead(t *testing.T) {
	const marker = `<meta name="at:canonical" content="at://did:plc:author/site.standard.document/story">`
	for _, page := range []string{marker, "<body>" + marker, "<head><script>" + marker + "</script></head>"} {
		if uri, ok := headDocument([]byte(page)); ok {
			t.Fatalf("accepted %s outside head metadata", uri.String())
		}
	}
}

func TestPublicationIconResolvesBlobThroughPDS(t *testing.T) {
	service := &resolver{pds: func(_ context.Context, did string) (string, error) {
		if did != "did:plc:publisher" {
			t.Fatalf("unexpected DID %s", did)
		}
		return "https://pds.example/", nil
	}}
	blob := map[string]any{"$type": "blob", "ref": map[string]any{"$link": "bafkicon"}, "mimeType": "image/png"}
	if got := service.publicationIcon(t.Context(), "did:plc:publisher", blob); got != "https://pds.example/xrpc/com.atproto.sync.getBlob?cid=bafkicon&did=did%3Aplc%3Apublisher" {
		t.Fatalf("unexpected blob icon %q", got)
	}
	if got := service.publicationIcon(t.Context(), "did:plc:publisher", "https://publisher.example/icon.png"); got != "https://publisher.example/icon.png" {
		t.Fatalf("unexpected URL icon %q", got)
	}
	if got := service.publicationIcon(t.Context(), "did:plc:publisher", "http://publisher.example/icon.png"); got != "" {
		t.Fatalf("accepted insecure icon %q", got)
	}
	service.pds = func(context.Context, string) (string, error) { return "https://atproto.brid.gy", nil }
	if got := service.publicationIcon(t.Context(), "did:plc:publisher", blob); got != "" {
		t.Fatalf("accepted Bridgy blob icon %q", got)
	}
}
