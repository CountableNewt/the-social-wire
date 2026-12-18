package articles

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
)

func TestPageMetadataPrefersOpenGraphAndResolvesImages(t *testing.T) {
	page := `<html><head>
		<title> Fallback   Title </title>
		<meta name="description" content="Plain description">
		<meta property="og:title" content="Story &amp; More">
		<meta property="og:description" content="OG description">
		<meta property="og:site_name" content="Publisher">
		<meta property="og:image" content="/images/card.png">
		<meta name="twitter:image" content="https://cdn.example/twitter.png">
	</head><body><meta property="og:title" content="Body Title"></body></html>`
	got := pageMetadata([]byte(page), "https://publisher.example/posts/story")
	want := linkPreview{
		URL: "https://publisher.example/posts/story", Title: "Story & More", Description: "OG description",
		Image: "https://publisher.example/images/card.png", SiteName: "Publisher",
	}
	if got != want {
		t.Fatalf("unexpected metadata:\n got %+v\nwant %+v", got, want)
	}
}

func TestPageMetadataFallsBackAndRejectsInsecureImages(t *testing.T) {
	page := `<head><title>Only   Title</title><meta name="twitter:description" content="Tweet text">
		<meta property="og:image" content="http://publisher.example/insecure.png">
		<meta name="twitter:image" content="//cdn.example/card.jpg"></head>`
	got := pageMetadata([]byte(page), "https://publisher.example/story")
	if got.Title != "Only Title" || got.Description != "Tweet text" || got.Image != "https://cdn.example/card.jpg" {
		t.Fatalf("unexpected fallback metadata: %+v", got)
	}
}

func TestRedirectedPreviewResolvesMediaAtDestination(t *testing.T) {
	const shared = "https://short.example/story"
	service := &resolver{
		page: func(context.Context, string) ([]byte, string, error) {
			return []byte(`<head><meta property="og:image" content="cover.png"></head>`), "https://publisher.example/blog/story", nil
		},
		permits: make(chan struct{}, 1),
	}
	got, err := service.preview(t.Context(), shared)
	if err != nil || got.URL != shared || got.Image != "https://publisher.example/blog/cover.png" {
		t.Fatalf("unexpected redirected preview: %+v, %v", got, err)
	}
}

func TestLinkPreviewUsesVerifiedStandardSiteRecordOverScrapedTags(t *testing.T) {
	const did = "did:plc:publisher"
	const document = "at://" + did + "/site.standard.document/story"
	const publication = "at://" + did + "/site.standard.publication/blog"
	service := &resolver{
		page: func(_ context.Context, target string) ([]byte, string, error) {
			// A soft-404 page that still declares the document, as a stale cache might.
			return []byte(`<html><head><title>Notes</title><meta property="og:title" content="Notes">
				<meta property="og:image" content="https://publisher.example/og.png">
				<link rel="site.standard.document" href="` + document + `"></head></html>`), target, nil
		},
		record: func(_ context.Context, subject atproto.ATURI) (*atproto.RepoRecord, error) {
			record := &atproto.RepoRecord{URI: subject.String(), Value: map[string]any{"$type": subject.Collection}}
			if subject.Collection == "site.standard.document" {
				record.Value["site"], record.Value["title"], record.Value["path"], record.Value["description"] = publication, "Real Title", "/story", "Real summary"
			} else {
				record.Value["url"], record.Value["name"] = "https://publisher.example", "Publisher"
			}
			return record, nil
		},
		permits: make(chan struct{}, 1), cache: make(map[string]cachedEmbed),
	}
	got, err := service.preview(t.Context(), "https://publisher.example/story")
	if err != nil {
		t.Fatal(err)
	}
	want := linkPreview{
		URL: "https://publisher.example/story", Title: "Real Title", Description: "Real summary",
		Image: "https://publisher.example/og.png", SiteName: "Publisher", DocumentURI: document,
	}
	if got != want {
		t.Fatalf("unexpected preview:\n got %+v\nwant %+v", got, want)
	}
	if _, cached := service.cache["https://publisher.example/story"]; !cached {
		t.Fatal("verified article was not shared with the article-embed cache")
	}
}

func TestLinkPreviewRejectsEmptyAndInvalidPages(t *testing.T) {
	service := &resolver{
		page: func(_ context.Context, target string) ([]byte, string, error) {
			return []byte(`<html><head></head><body>Hi</body></html>`), target, nil
		},
		permits: make(chan struct{}, 1), cache: make(map[string]cachedEmbed),
	}
	if _, err := service.preview(t.Context(), "https://publisher.example/empty"); !errors.Is(err, missingArticle) {
		t.Fatalf("empty page returned %v", err)
	}
	if _, err := service.preview(t.Context(), "http://publisher.example/story"); !errors.Is(err, invalidURL) {
		t.Fatalf("insecure URL returned %v", err)
	}
}

func TestCompleteHead(t *testing.T) {
	for page, want := range map[string]bool{
		`<head><meta property="og:title" content="The Arena"></HEAD><body>`: true,
		`<head><script>const tag = "</head>"</script>`:                      false,
		`<head><!-- </head> -->`:                                            false,
		`<head></hea`:                                                       false,
		`<body></head>`:                                                     false,
	} {
		if completeHead([]byte(page)) != want {
			t.Errorf("completeHead(%q) should be %v", page, want)
		}
	}
}

func TestLargeVideoPagePreview(t *testing.T) {
	const target = "https://www.youtube.com/watch?v=XYkTDV1E6HU"
	const head = `<head><meta property="og:title" content="The Arena"></head><body>`
	padding := strings.Repeat("x", 1<<20)
	reader := strings.NewReader(head + padding)
	body, resolved, err := readPage(reader, target)
	if err != nil || resolved != target || reader.Len() != len(head)-1 || pageMetadata(body, resolved).Title != "The Arena" {
		t.Fatalf("preview failed: %v, remaining bytes %d", err, reader.Len())
	}
	if _, _, err := readPage(strings.NewReader("<head>"+padding+"</head>"), target); err == nil {
		t.Fatal("accepted oversized head")
	}
}
