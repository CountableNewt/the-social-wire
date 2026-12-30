package articles

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/net/html"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
)

const (
	maxPreviewTitleRunes       = 1000
	maxPreviewDescriptionRunes = 3000
	maxPreviewSiteNameRunes    = 300
)

// linkPreview is composer link-card metadata. When the page is a verified
// Standard.site article, Title and Description come from its document record
// and DocumentURI is set; scraped tags can come from a soft-404 or stale page.
type linkPreview struct {
	URL         string `json:"url"`
	Title       string `json:"title,omitempty"`
	Description string `json:"description,omitempty"`
	Image       string `json:"image,omitempty"`
	SiteName    string `json:"siteName,omitempty"`
	DocumentURI string `json:"documentUri,omitempty"`
}

func (s *resolver) handlePreview(w http.ResponseWriter, r *http.Request) error {
	ctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
	defer cancel()
	if reqctx.ViewerDID(ctx) == "" {
		return responseError(w, http.StatusUnauthorized, "Authentication is required")
	}
	value, err := s.preview(ctx, r.URL.Query().Get("url"))
	switch {
	case errors.Is(err, invalidURL):
		return responseError(w, http.StatusBadRequest, "Link preview unavailable")
	case errors.Is(err, missingArticle):
		return responseError(w, http.StatusNotFound, "Link preview unavailable")
	case err != nil:
		return responseError(w, http.StatusBadGateway, "Link preview unavailable")
	}
	// Previews are not cached server-side: a just-published page must not keep
	// serving the metadata of the fallback page that preceded it.
	w.Header().Set("Cache-Control", "private, no-store")
	return httpx.OK(w, value)
}

func (s *resolver) preview(ctx context.Context, raw string) (linkPreview, error) {
	key, err := articleURL(raw)
	if err != nil {
		return linkPreview{}, err
	}
	page, err := s.lookup(ctx, key)
	if err != nil {
		if fallback, ok, fbErr := s.youtubeFallback(ctx, key); ok {
			if fbErr != nil {
				if errors.Is(fbErr, missingArticle) {
					return linkPreview{}, missingArticle
				}
				return linkPreview{}, err
			}
			return fallback, nil
		}
		return linkPreview{}, err
	}
	value := pageMetadata(page.body, page.finalURL)
	value.URL = key
	// Failed verification still allows a preview from the fetched page.
	if page.verificationErr == nil {
		article := page.article
		value.Title, value.Description, value.DocumentURI = article.Title, article.Description, article.DocumentURI
		if value.SiteName == "" {
			value.SiteName = article.PublicationName
		}
	}
	if err := ctx.Err(); err != nil {
		return linkPreview{}, err
	}
	if page.verificationErr != nil && needsYouTubeFallback(value) {
		if fallback, ok, fbErr := s.youtubeFallback(ctx, key); ok {
			if fbErr == nil {
				return fallback, nil
			}
			if errors.Is(fbErr, missingArticle) {
				return linkPreview{}, missingArticle
			}
		}
	}
	if value.Title == "" && value.Description == "" && value.Image == "" {
		return linkPreview{}, missingArticle
	}
	return value, nil
}

// pageMetadata reads Open Graph, Twitter and HTML metadata from the document
// head. Relative image URLs resolve against pageURL; only HTTPS images are kept
// because card thumbnails are fetched through the HTTPS-only image proxy.
func pageMetadata(body []byte, pageURL string) linkPreview {
	meta := map[string]string{}
	title := ""
	tokenizer := html.NewTokenizer(bytes.NewReader(body))
scan:
	for tokenType := tokenizer.Next(); tokenType != html.ErrorToken; tokenType = tokenizer.Next() {
		switch tokenType {
		case html.StartTagToken, html.SelfClosingTagToken:
			token := tokenizer.Token()
			switch token.Data {
			case "body":
				break scan
			case "title":
				if title == "" && tokenizer.Next() == html.TextToken {
					title = string(tokenizer.Text())
				}
			case "meta":
				var key, content string
				for _, attr := range token.Attr {
					switch attr.Key {
					case "property", "name":
						if key == "" {
							key = strings.ToLower(strings.TrimSpace(attr.Val))
						}
					case "content":
						content = attr.Val
					}
				}
				if key != "" && strings.TrimSpace(content) != "" {
					if _, seen := meta[key]; !seen {
						meta[key] = content
					}
				}
			}
		case html.EndTagToken:
			if name, _ := tokenizer.TagName(); string(name) == "head" {
				break scan
			}
		}
	}
	first := func(keys ...string) string {
		for _, key := range keys {
			if value := strings.TrimSpace(meta[key]); value != "" {
				return value
			}
		}
		return ""
	}
	value := linkPreview{
		URL:         pageURL,
		Title:       clip(firstNonEmpty(first("og:title", "twitter:title"), title), maxPreviewTitleRunes),
		Description: clip(first("og:description", "twitter:description", "description"), maxPreviewDescriptionRunes),
		SiteName:    clip(first("og:site_name", "application-name"), maxPreviewSiteNameRunes),
	}
	base, _ := url.Parse(pageURL)
	for _, key := range []string{"og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src"} {
		if image := httpsImageURL(base, meta[key]); image != "" {
			value.Image = image
			break
		}
	}
	return value
}

func httpsImageURL(base *url.URL, raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" || base == nil {
		return ""
	}
	ref, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	resolved := base.ResolveReference(ref)
	if resolved.Scheme != "https" || resolved.Hostname() == "" || resolved.User != nil || len(resolved.String()) > 4096 {
		return ""
	}
	return resolved.String()
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if value = strings.TrimSpace(value); value != "" {
			return value
		}
	}
	return ""
}

func clip(value string, limit int) string {
	value = strings.Join(strings.Fields(value), " ")
	if utf8.RuneCountInString(value) <= limit {
		return value
	}
	return string([]rune(value)[:limit])
}
