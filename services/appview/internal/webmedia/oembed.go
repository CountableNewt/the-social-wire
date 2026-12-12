package webmedia

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"golang.org/x/net/html"
)

func (s service) oembed(w http.ResponseWriter, r *http.Request) error {
	raw := r.URL.Query().Get("url")
	if raw == "" {
		return failure(w, 400, "missing url")
	}
	page := target(raw, false)
	if page == nil {
		return failure(w, 400, "invalid url")
	}
	body := s.embedFetch(r.Context(), page, true)
	endpoint, article := discover(body)
	result := map[string]any{"ok": false, "reason": "not_found"}
	if article != "" {
		result["pageAtUri"] = article
	}
	fallback := "https://" + page.Host + "/wp-json/oembed/1.0/embed"
	endpoints := []string{fallback}
	if endpoint != "" && endpoint != fallback {
		endpoints = []string{endpoint, fallback}
	}
	for _, rawEndpoint := range endpoints {
		u := target(rawEndpoint, false)
		if u == nil {
			continue
		}
		q := u.Query()
		q.Set("url", page.String())
		q.Set("format", "json")
		u.RawQuery = q.Encode()
		if embed := parseEmbed(s.embedFetch(r.Context(), u, false)); embed != nil {
			delete(result, "reason")
			result["ok"] = true
			result["oembed"] = embed
			result["canonicalUrl"] = page.String()
			break
		}
	}
	return httpx.OK(w, result)
}

func (s service) embedFetch(parent context.Context, u *url.URL, page bool) []byte {
	const timeout = 8 * time.Second
	ctx, cancel := context.WithTimeout(parent, timeout)
	defer cancel()
	accept := "application/json"
	if page {
		accept = "text/html,application/json,*/*"
	}
	res, err := s.open(ctx, http.MethodGet, u, timeout, map[string]string{"User-Agent": "the-social-wire/oembed", "Accept": accept}, 5)
	if err != nil {
		return nil
	}
	defer res.Body.Close()
	if res.StatusCode/100 != 2 || (page && !strings.Contains(strings.ToLower(res.Header.Get("Content-Type")), "text/html")) {
		return nil
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, 512_000))
	if err != nil {
		return nil
	}
	return body
}

var articleURI = regexp.MustCompile(`^at://[^/\s"'<>]+/site\.standard\.(?:document|entry)/[^/\s"'<>?#]+$`)

func discover(body []byte) (endpoint, article string) {
	z := html.NewTokenizer(bytes.NewReader(body))
	for {
		kind := z.Next()
		if kind == html.ErrorToken {
			return
		}
		if kind != html.StartTagToken && kind != html.SelfClosingTagToken && kind != html.EndTagToken {
			continue
		}
		token := z.Token()
		if token.Data == "body" || (kind == html.EndTagToken && token.Data == "head") {
			return
		}
		if kind == html.EndTagToken || (token.Data != "link" && token.Data != "meta") {
			continue
		}
		attrs := map[string]string{}
		for _, attr := range token.Attr {
			attrs[attr.Key] = strings.TrimSpace(attr.Val)
		}
		if endpoint == "" && token.Data == "link" && strings.EqualFold(attrs["type"], "application/json+oembed") && target(attrs["href"], false) != nil {
			endpoint = attrs["href"]
		}
		if article != "" {
			continue
		}
		for _, key := range []string{"name", "property", "itemprop", "rel"} {
			for _, name := range strings.Fields(strings.ToLower(attrs[key])) {
				switch name {
				case "site.standard.document", "site.standard.entry":
					if key != "rel" {
						continue
					}
				case "at-uri", "at:canonical", "at:uri", "atproto:uri", "atproto-uri", "standard-site-at-uri", "standard.site.at-uri":
				default:
					continue
				}
				if articleURI.MatchString(attrs["content"]) {
					article = attrs["content"]
				} else if articleURI.MatchString(attrs["href"]) {
					article = attrs["href"]
				}
			}
		}
	}
}

var (
	iframePattern = regexp.MustCompile(`(?i)<iframe\b`)
	tagPattern    = regexp.MustCompile(`<[^>]+>`)
)

// Forward only the typed oEmbed fields the client renders.
func parseEmbed(raw []byte) map[string]any {
	var data map[string]any
	if json.Unmarshal(raw, &data) != nil {
		return nil
	}
	out := map[string]any{}
	for _, key := range []string{"type", "version", "title", "author_name", "provider_name", "provider_url", "thumbnail_url", "url", "html"} {
		if value, ok := data[key].(string); ok && strings.TrimSpace(value) != "" {
			out[key] = strings.TrimSpace(value)
		}
	}
	for _, key := range []string{"cache_age", "thumbnail_width", "thumbnail_height", "width", "height"} {
		if value, ok := data[key].(float64); ok {
			out[key] = value
		}
	}
	markup, _ := out["html"].(string)
	link, _ := out["url"].(string)
	switch out["type"] {
	case "video":
		if markup != "" {
			return out
		}
		fallthrough
	case "photo":
		if target(link, false) != nil {
			return out
		}
	case "rich":
		text := strings.Join(strings.Fields(tagPattern.ReplaceAllString(markup, " ")), " ")
		if iframePattern.MatchString(markup) || utf8.RuneCountInString(text) >= 40 {
			return out
		}
	}
	return nil
}
