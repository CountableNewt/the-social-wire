package webmedia

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/mmcdole/gofeed"
)

func (s service) branding(w http.ResponseWriter, r *http.Request) error {
	query := r.URL.Query()
	raw := strings.TrimSpace(query.Get("url"))
	if raw == "" {
		return failure(w, 400, "missing url")
	}
	u := feedTarget(raw)
	if u == nil {
		return failure(w, 400, "invalid url")
	}
	if query.Get("brandingOnly") != "1" {
		return failure(w, 400, "brandingOnly=1 is required")
	}
	const timeout = 12 * time.Second
	ctx, cancel := context.WithTimeout(r.Context(), timeout)
	defer cancel()
	res, err := s.open(ctx, http.MethodGet, u, timeout, map[string]string{
		"User-Agent": "the-social-wire/rss-fetch",
		"Accept":     "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, text/html;q=0.7, */*;q=0.5",
	}, 5)
	if err != nil {
		return failure(w, 502, "failed to fetch feed")
	}
	defer res.Body.Close()
	if res.StatusCode/100 != 2 && res.StatusCode != 403 && res.StatusCode != 406 && res.StatusCode != 415 {
		return failure(w, 502, "failed to fetch feed")
	}
	const maxFeedBytes = 2 << 20
	body, err := io.ReadAll(io.LimitReader(res.Body, maxFeedBytes+1))
	if err != nil || len(body) > maxFeedBytes {
		return failure(w, 502, "failed to fetch feed")
	}
	feed, err := gofeed.NewParser().Parse(bytes.NewReader(body))
	if err != nil {
		return failure(w, 502, "failed to fetch feed")
	}
	origin := "https://" + u.Host
	branding := map[string]string{"normalizedUrl": u.String(), "siteUrl": origin, "faviconFallbackUrl": origin + "/favicon.ico"}
	if site := feedTarget(feed.Link); site != nil {
		branding["siteUrl"] = "https://" + site.Host
	}
	if feed.Image != nil {
		if icon := feedTarget(feed.Image.URL); icon != nil {
			branding["feedIconUrl"] = icon.String()
		}
	}
	return httpx.OK(w, branding)
}

// Match web RSS identity normalization without re-encoding signed query strings.
func feedTarget(raw string) *url.URL {
	u := target(raw, true)
	if u == nil {
		return nil
	}
	parts := strings.Split(u.RawQuery, "&")
	hasBridge := false
	for _, part := range parts {
		key, _, _ := strings.Cut(part, "=")
		key, _ = url.QueryUnescape(key)
		if strings.HasPrefix(strings.ToLower(key), "bridge") {
			hasBridge = true
			break
		}
	}
	if hasBridge {
		kept := parts[:0]
		for _, part := range parts {
			key, _, _ := strings.Cut(part, "=")
			key, _ = url.QueryUnescape(key)
			if !strings.HasPrefix(strings.ToLower(key), "bridge") && !strings.EqualFold(key, "completed") {
				kept = append(kept, part)
			}
		}
		u.RawQuery = strings.Join(kept, "&")
	}
	if u.Path == "/" && u.RawQuery == "" && u.Fragment == "" {
		u.Path = ""
	}
	return u
}
