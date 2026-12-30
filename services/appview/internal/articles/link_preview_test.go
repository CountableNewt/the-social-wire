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

func TestReadHTMLPrefixBoundsLargePagesWithoutRejectingHeadMetadata(t *testing.T) {
	// Mirror a YouTube watch page: >1 MiB total HTML with metadata inside <head>.
	head := `<html><head>` + strings.Repeat(`<script>/*pad*/</script>`, 40000) +
		`<meta property="og:title" content="Animals As Leaders">` +
		`<meta property="og:description" content="Live in Anaheim">` +
		`<meta property="og:image" content="https://i.ytimg.com/vi/0mCWn9Jt5Wk/maxresdefault.jpg">` +
		`<meta property="og:site_name" content="YouTube"></head>`
	largePage := head + `<body>` + strings.Repeat("x", maxHTMLHeadBytes) + `</body></html>`
	prefix, err := readHTMLPrefix(strings.NewReader(largePage), maxHTMLHeadBytes)
	if err != nil {
		t.Fatal(err)
	}
	if len(prefix) != maxHTMLHeadBytes {
		t.Fatalf("expected bounded prefix of %d bytes, got %d", maxHTMLHeadBytes, len(prefix))
	}
	got := pageMetadata(prefix, "https://www.youtube.com/watch?v=0mCWn9Jt5Wk")
	if got.Title != "Animals As Leaders" || got.Description != "Live in Anaheim" ||
		got.Image != "https://i.ytimg.com/vi/0mCWn9Jt5Wk/maxresdefault.jpg" || got.SiteName != "YouTube" {
		t.Fatalf("unexpected metadata from large page: %+v", got)
	}
}

func TestYouTubeVideoID(t *testing.T) {
	const id = "0mCWn9Jt5Wk"
	for _, raw := range []string{
		"https://youtu.be/" + id + "?si=UPqqSIGJjD2heybI",
		"https://www.youtube.com/watch?v=" + id + "&si=tracking",
		"https://youtube.com/watch?v=" + id,
		"https://m.youtube.com/watch?v=" + id,
		"https://music.youtube.com/watch?v=" + id,
		"https://www.youtube-nocookie.com/embed/" + id,
		"https://www.youtube.com/shorts/" + id,
		"https://www.youtube.com/live/" + id + "/",
	} {
		if got := youtubeVideoID(raw); got != id {
			t.Errorf("youtubeVideoID(%q) = %q, want %q", raw, got, id)
		}
	}
	for _, raw := range []string{
		"https://youtube.com.evil.test/watch?v=" + id,
		"https://youtu.be/" + id + "/extra",
		"https://www.youtube.com:444/watch?v=" + id,
		"https://www.youtube.com/playlist?list=PL123",
		"https://www.youtube.com/watch?v=short",
		"http://youtu.be/" + id,
	} {
		if got := youtubeVideoID(raw); got != "" {
			t.Errorf("youtubeVideoID(%q) = %q, want empty", raw, got)
		}
	}
}

func TestYouTubePreviewPrefersHTMLAndFallsBackToOEmbed(t *testing.T) {
	const shared = "https://youtu.be/0mCWn9Jt5Wk?si=UPqqSIGJjD2heybI"
	const id = "0mCWn9Jt5Wk"

	t.Run("prefers HTML metadata when available", func(t *testing.T) {
		oembedCalls := 0
		service := &resolver{
			page: func(context.Context, string) ([]byte, string, error) {
				return []byte(`<head><meta property="og:title" content="Live Video"><meta property="og:description" content="Full description"><meta property="og:image" content="https://i.ytimg.com/vi/` + id + `/maxresdefault.jpg"><meta property="og:site_name" content="YouTube"></head>`),
					"https://www.youtube.com/watch?v=" + id, nil
			},
			youtubeOEmbed: func(context.Context, string) (linkPreview, error) {
				oembedCalls++
				return linkPreview{Title: "From oEmbed"}, nil
			},
			permits: make(chan struct{}, 1),
		}
		got, err := service.preview(t.Context(), shared)
		if err != nil {
			t.Fatal(err)
		}
		if oembedCalls != 0 || got.URL != shared || got.Title != "Live Video" || got.Description != "Full description" {
			t.Fatalf("unexpected preview: %+v (oembedCalls=%d)", got, oembedCalls)
		}
	})

	t.Run("falls back to oEmbed when HTML fetch fails", func(t *testing.T) {
		var seenID string
		service := &resolver{
			page: func(context.Context, string) ([]byte, string, error) {
				return nil, "", &pageFailure{"http_status", 429}
			},
			youtubeOEmbed: func(_ context.Context, videoID string) (linkPreview, error) {
				seenID = videoID
				return linkPreview{
					Title:       "Animals As Leaders - Arithmophobia",
					Description: "SUMERIAN",
					Image:       "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg",
					SiteName:    "YouTube",
				}, nil
			},
			permits: make(chan struct{}, 1),
		}
		got, err := service.preview(t.Context(), shared)
		if err != nil {
			t.Fatal(err)
		}
		if seenID != id || got.URL != shared || got.Title != "Animals As Leaders - Arithmophobia" || got.Image != "https://i.ytimg.com/vi/"+id+"/hqdefault.jpg" {
			t.Fatalf("unexpected fallback preview: %+v (seenID=%q)", got, seenID)
		}
	})

	t.Run("falls back to oEmbed on consent or shell HTML", func(t *testing.T) {
		for _, htmlDoc := range []string{
			`<head><title>Before you continue to YouTube</title></head>`,
			`<head><title> - YouTube</title></head>`,
			`<head></head>`,
		} {
			service := &resolver{
				page: func(context.Context, string) ([]byte, string, error) {
					return []byte(htmlDoc), "https://consent.youtube.com/m", nil
				},
				youtubeOEmbed: func(context.Context, string) (linkPreview, error) {
					return linkPreview{
						Title:    "Recovered Title",
						Image:    "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg",
						SiteName: "YouTube",
					}, nil
				},
				permits: make(chan struct{}, 1),
			}
			got, err := service.preview(t.Context(), shared)
			if err != nil || got.URL != shared || got.Title != "Recovered Title" {
				t.Fatalf("html=%q returned %+v, %v", htmlDoc, got, err)
			}
		}
	})

	t.Run("does not invoke YouTube oEmbed for non-YouTube URLs", func(t *testing.T) {
		oembedCalls := 0
		service := &resolver{
			page: func(context.Context, string) ([]byte, string, error) {
				return nil, "", &pageFailure{"http_status", 429}
			},
			youtubeOEmbed: func(context.Context, string) (linkPreview, error) {
				oembedCalls++
				return linkPreview{Title: "Unexpected"}, nil
			},
			permits: make(chan struct{}, 1),
		}
		if _, err := service.preview(t.Context(), "https://publisher.example/story"); !errors.Is(err, unavailable) {
			t.Fatalf("expected unavailable error, got %v", err)
		}
		if oembedCalls != 0 {
			t.Fatalf("expected 0 YouTube oEmbed calls, got %d", oembedCalls)
		}
	})
}

func TestParseYouTubeOEmbed(t *testing.T) {
	got, err := parseYouTubeOEmbed([]byte(`{
		"title": "Animals As Leaders - Arithmophobia",
		"author_name": "SUMERIAN",
		"provider_name": "YouTube",
		"thumbnail_url": "https://i.ytimg.com/vi/0mCWn9Jt5Wk/hqdefault.jpg"
	}`))
	if err != nil {
		t.Fatal(err)
	}
	want := linkPreview{
		Title:       "Animals As Leaders - Arithmophobia",
		Description: "SUMERIAN",
		Image:       "https://i.ytimg.com/vi/0mCWn9Jt5Wk/hqdefault.jpg",
		SiteName:    "YouTube",
	}
	if got != want {
		t.Fatalf("unexpected oEmbed preview:\n got %+v\nwant %+v", got, want)
	}
	gotInsecure, err := parseYouTubeOEmbed([]byte(`{"title":"Only Title","thumbnail_url":"http://i.ytimg.com/vi/0mCWn9Jt5Wk/hqdefault.jpg"}`))
	if err != nil || gotInsecure.Image != "" || gotInsecure.SiteName != "YouTube" {
		t.Fatalf("unexpected insecure thumbnail handling: %+v, %v", gotInsecure, err)
	}
}
