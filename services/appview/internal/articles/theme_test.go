package articles

import (
	"context"
	"testing"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
)

func TestPublicationThemeExtractsBasicThemeAndHostFonts(t *testing.T) {
	t.Run("basicTheme RGB and Leaflet fonts", func(t *testing.T) {
		got := publicationTheme(map[string]any{
			"basicTheme": map[string]any{
				"$type":            "site.standard.theme.basic",
				"background":       map[string]any{"r": float64(250), "g": float64(244), "b": float64(234)},
				"foreground":       map[string]any{"r": float64(35), "g": float64(25), "b": float64(20)},
				"accent":           map[string]any{"r": float64(200), "g": float64(70), "b": float64(27)},
				"accentForeground": map[string]any{"r": float64(255), "g": float64(255), "b": float64(255)},
			},
			"theme": map[string]any{
				"$type":       "pub.leaflet.publication#theme",
				"headingFont": "Lora",
				"bodyFont":    "Source Sans 3",
			},
		})
		if got == nil {
			t.Fatal("expected extracted theme")
		}
		if got.Background != "#faf4ea" || got.Foreground != "#231914" ||
			got.Accent != "#c8461b" || got.AccentForeground != "#ffffff" {
			t.Fatalf("unexpected colors: %+v", got)
		}
		if got.HeadingFont != "Lora" || got.BodyFont != "Source Sans 3" {
			t.Fatalf("unexpected fonts: %+v", got)
		}
	})

	t.Run("Pckt single font and light color fallback", func(t *testing.T) {
		got := publicationTheme(map[string]any{
			"theme": map[string]any{
				"$type": "blog.pckt.theme",
				"font":  "lora",
				"light": map[string]any{
					"background": "#FFF",
					"text":       "#1f2937",
					"accent":     "#15803D",
				},
			},
		})
		if got == nil {
			t.Fatal("expected Pckt theme")
		}
		if got.Background != "#ffffff" || got.Foreground != "#1f2937" || got.Accent != "#15803d" {
			t.Fatalf("unexpected Pckt colors: %+v", got)
		}
		if got.HeadingFont != "lora" || got.BodyFont != "lora" {
			t.Fatalf("unexpected Pckt fonts: %+v", got)
		}
	})

	t.Run("drops invalid channels and unsafe font strings", func(t *testing.T) {
		got := publicationTheme(map[string]any{
			"basicTheme": map[string]any{
				"background": map[string]any{"r": float64(300), "g": float64(0), "b": float64(0)},
				"foreground": "not-a-color",
				"accent":     map[string]any{"hex": "#abc"},
			},
			"theme": map[string]any{
				"headingFont": "Lora; url(javascript:alert(1))",
				"bodyFont":    "Atkinson Hyperlegible Next",
			},
		})
		if got == nil {
			t.Fatal("expected partial valid theme")
		}
		if got.Background != "" || got.Foreground != "" || got.Accent != "#aabbcc" {
			t.Fatalf("unexpected sanitized colors: %+v", got)
		}
		if got.HeadingFont != "" || got.BodyFont != "Atkinson Hyperlegible Next" {
			t.Fatalf("unexpected sanitized fonts: %+v", got)
		}
	})

	t.Run("returns nil when no theme fields exist", func(t *testing.T) {
		if got := publicationTheme(map[string]any{"name": "Plain Blog"}); got != nil {
			t.Fatalf("expected nil theme, got %+v", got)
		}
	})
}

func TestVerifyIncludesPublicationTheme(t *testing.T) {
	const article = "https://amberpress.example/story"
	const did = "did:plc:amber"
	const document = "at://" + did + "/site.standard.document/story"
	const publication = "at://" + did + "/site.standard.publication/blog"

	service := &resolver{
		page: func(_ context.Context, target string) ([]byte, string, error) {
			return []byte(`<html><head><link rel="site.standard.document" href="` + document + `"></head></html>`), target, nil
		},
		record: func(_ context.Context, subject atproto.ATURI) (*atproto.RepoRecord, error) {
			if subject.Collection == "site.standard.document" {
				return &atproto.RepoRecord{
					URI: subject.String(),
					Value: map[string]any{
						"$type": subject.Collection,
						"site":  publication,
						"title": "Slow Magazines",
						"path":  "/story",
					},
				}, nil
			}
			return &atproto.RepoRecord{
				URI: subject.String(),
				Value: map[string]any{
					"$type": subject.Collection,
					"url":   "https://amberpress.example",
					"name":  "Amber Press",
					"basicTheme": map[string]any{
						"background":       map[string]any{"r": float64(250), "g": float64(244), "b": float64(234)},
						"foreground":       map[string]any{"r": float64(35), "g": float64(25), "b": float64(20)},
						"accent":           map[string]any{"r": float64(200), "g": float64(70), "b": float64(27)},
						"accentForeground": map[string]any{"r": float64(255), "g": float64(255), "b": float64(255)},
					},
					"theme": map[string]any{
						"headingFont": "Lora",
						"bodyFont":    "Source Sans 3",
					},
				},
			}, nil
		},
		permits: make(chan struct{}, 1),
		cache:   make(map[string]cachedEmbed),
	}

	result, err := service.resolve(t.Context(), article)
	if err != nil {
		t.Fatalf("resolve failed: %v", err)
	}
	if result.Theme == nil || result.Theme.Accent != "#c8461b" || result.Theme.HeadingFont != "Lora" || result.Theme.BodyFont != "Source Sans 3" {
		t.Fatalf("unexpected embed theme: %+v", result.Theme)
	}
}
