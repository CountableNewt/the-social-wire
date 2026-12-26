package webmedia

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
)

type fakeMedia func(*http.Request) *http.Response

func (f fakeMedia) OpenMethod(ctx context.Context, method, raw string, _ time.Duration, headers map[string]string) (*http.Response, error) {
	r, err := http.NewRequestWithContext(ctx, method, raw, nil)
	if err != nil {
		return nil, err
	}
	for k, v := range headers {
		r.Header.Set(k, v)
	}
	if f == nil {
		panic("unexpected outbound request")
	}
	res := f(r)
	if res == nil {
		return nil, errors.New("unavailable")
	}
	res.Request = r
	return res, nil
}

func response(status int, mime, body string) *http.Response {
	return &http.Response{StatusCode: status, Header: http.Header{"Content-Type": {mime}}, Body: io.NopCloser(strings.NewReader(body)), ContentLength: int64(len(body))}
}

func proxy(t *testing.T, path string, media fakeMedia, status int) *httptest.ResponseRecorder {
	t.Helper()
	router := httpx.NewRouter()
	service{media}.register(router)
	req := httptest.NewRequest("GET", "https://reader.example/api/"+path, nil)
	req.Header.Set("Authorization", "Bearer private")
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != status {
		t.Fatalf("%s: status %d, want %d", path, rec.Code, status)
	}
	return rec
}

func TestRejectInvalidTargets(t *testing.T) {
	for _, name := range []string{"bluesky-card-thumb", "rss-feed", "oembed", "embed-frame"} {
		for _, raw := range []string{"", "test", "ftp://host/a", "https://user:pass@host/a", "https://localhost", "https://[::1]", "https://10.0.0.1", "https://host.internal"} {
			proxy(t, name+"?brandingOnly=1&url="+url.QueryEscape(raw), nil, 400)
		}
		if name != "rss-feed" {
			proxy(t, name+"?url=http://publisher.example", nil, 400)
		}
	}
	proxy(t, "rss-feed?url=https://example.com", nil, 400)
}

func TestImages(t *testing.T) {
	const path = "bluesky-card-thumb?url=https://cdn.example/image.png"
	small := proxy(t, path, func(r *http.Request) *http.Response {
		if r.Header.Get("Authorization") != "" || r.Method != "GET" {
			t.Fatal("credentials forwarded or wrong method")
		}
		return response(200, "image/png; charset=binary", "abc")
	}, 200)
	if small.Body.String() != "abc" || small.Header().Get("Content-Length") != "3" || small.Header().Get("Content-Type") != "image/png" {
		t.Fatal(small.Header())
	}
	original := strings.Repeat("x", 4_600_000)
	large := proxy(t, path+"&purpose=original", func(*http.Request) *http.Response { return response(200, "image/webp", original) }, 200)
	if !large.Flushed || large.Header().Get("Content-Length") != "" || large.Body.String() != original {
		t.Fatal("original was buffered or changed")
	}
	proxy(t, path, func(*http.Request) *http.Response { return response(200, "text/plain", "abc") }, 415)
	proxy(t, path, func(*http.Request) *http.Response { return nil }, 502)
	for _, tc := range []struct {
		params string
		size   int
	}{{"", 1_000_001}, {"&purpose=original", 10_000_001}} {
		for _, length := range []int64{-1, int64(tc.size)} {
			proxy(t, path+tc.params, func(*http.Request) *http.Response {
				res := response(200, "image/png", strings.Repeat("x", tc.size))
				res.ContentLength = length
				return res
			}, 413)
		}
	}
	for _, destination := range []string{"http://cdn.example", "https://user:pass@cdn.example", "https://127.0.0.1"} {
		proxy(t, path+"&purpose=original", func(r *http.Request) *http.Response {
			if r.URL.Host != "cdn.example" || r.URL.Path != "/image.png" {
				t.Fatal("followed invalid redirect")
			}
			res := response(302, "", "")
			res.Header.Set("Location", destination)
			return res
		}, 400)
	}
}

func TestBranding(t *testing.T) {
	const path = "rss-feed?brandingOnly=1&url=http://feeds.example/rss"
	for _, feed := range []string{
		`<rss version="2.0"><channel><title>Blog</title><link>http://blog.example/home</link><image><url>http://cdn.example/logo.png</url></image></channel></rss>`,
		`<feed xmlns="http://www.w3.org/2005/Atom"><title>Blog</title><link rel="alternate" href="https://blog.example/home"/><icon>https://cdn.example/logo.png</icon></feed>`,
		`<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel><title>Blog</title><link>https://blog.example/home</link><itunes:image href="https://cdn.example/logo.png"/></channel></rss>`,
	} {
		rec := proxy(t, path, func(r *http.Request) *http.Response {
			if r.URL.Scheme != "https" {
				t.Fatal("did not upgrade feed")
			}
			return response(200, "application/xml", feed)
		}, 200)
		var got map[string]string
		if json.Unmarshal(rec.Body.Bytes(), &got) != nil || got["siteUrl"] != "https://blog.example" || got["normalizedUrl"] != "https://feeds.example/rss" || got["faviconFallbackUrl"] != "https://feeds.example/favicon.ico" || got["feedIconUrl"] != "https://cdn.example/logo.png" {
			t.Error(rec.Body.String())
		}
	}
	proxy(t, path, func(*http.Request) *http.Response { return response(200, "text/html", "invalid") }, 502)
}

func TestFrameProbe(t *testing.T) {
	const path = "embed-frame?url=https://publisher.example"
	methods := ""
	rec := proxy(t, path, func(r *http.Request) *http.Response {
		methods += r.Method
		if r.Method == "HEAD" {
			return response(405, "", "")
		}
		if r.Header.Get("Range") != "bytes=0-0" {
			t.Fatal("missing range")
		}
		res := response(200, "text/html", "")
		res.Header.Set("Content-Security-Policy", "frame-ancestors 'self'")
		return res
	}, 200)
	if methods != "HEADGET" || !strings.Contains(rec.Body.String(), `"frameable":false`) {
		t.Error(rec.Body.String())
	}
	if !strings.Contains(proxy(t, path, func(*http.Request) *http.Response { return nil }, 200).Body.String(), `"frameable":true`) {
		t.Fatal("probe failure blocked iframe")
	}
}

func TestFramePolicy(t *testing.T) {
	for _, tc := range []struct {
		xfo, csp string
		allowed  bool
	}{
		{"DENY", "", false}, {"SAMEORIGIN, ALLOWALL", "", false}, {"", "default-src 'self'", true},
		{"", "frame-ancestors 'none'", false}, {"", "frame-ancestors 'self'", false},
		{"", "frame-ancestors *", true}, {"", "frame-ancestors https://other.example", false},
		{"", "frame-ancestors https://reader.example", true}, {"", "frame-ancestors a.com; frame-ancestors reader.example", true},
	} {
		h := http.Header{}
		h.Set("X-Frame-Options", tc.xfo)
		h.Set("Content-Security-Policy", tc.csp)
		if frameable(h, "reader.example") != tc.allowed {
			t.Error(tc)
		}
	}
}

func TestDiscovery(t *testing.T) {
	const uri = "at://did:plc:author/site.standard.document/post"
	for _, tag := range []string{`<meta name="at-uri" content="` + uri + `">`, `<meta name="at:canonical" content="` + uri + `">`, `<link rel="alternate site.standard.document" href="` + uri + `">`, `<link rel="site.standard.entry" href="` + uri + `">`} {
		if _, article := discover([]byte("<head>" + tag + "</head>")); article != uri {
			t.Error(tag)
		}
	}
	for _, tag := range []string{`<meta name="at-uri" content="at://did:plc:author/site.standard.publication/post">`, `<link rel="alternate" href="` + uri + `">`, `<body><meta name="at-uri" content="` + uri + `">`} {
		if _, article := discover([]byte(tag)); article != "" {
			t.Error(tag)
		}
	}
}

func TestOEmbed(t *testing.T) {
	const path = "oembed?url=https://publisher.example/post"
	contexts := map[context.Context]bool{}
	media := func(r *http.Request) *http.Response {
		if _, ok := r.Context().Deadline(); !ok || contexts[r.Context()] || r.Context().Err() != nil {
			t.Fatal("expected fresh deadline")
		}
		contexts[r.Context()] = true
		if r.URL.Path == "/post" {
			return response(200, "text/html", `<head><link type="application/json+oembed" href="https://provider.example/api"><meta name="at-uri" content="at://did:plc:user/site.standard.document/123"></head>`)
		}
		if r.URL.Query().Get("format") != "json" || r.URL.Query().Get("url") != "https://publisher.example/post" {
			t.Error(r.URL)
		}
		if r.URL.Path == "/api" {
			return response(200, "application/json", `{"type":"link"}`)
		}
		if r.URL.Path != "/wp-json/oembed/1.0/embed" {
			t.Error(r.URL)
		}
		return response(200, "application/json", `{"type":"rich","html":"<iframe></iframe>","secret":true}`)
	}
	for range 2 {
		rec := proxy(t, path, media, 200)
		body := rec.Body.String()
		if !strings.Contains(body, `"ok":true`) || !strings.Contains(body, "at://did:plc:user/site.standard.document/123") || strings.Contains(body, "secret") {
			t.Error(body)
		}
	}
	if len(contexts) != 6 {
		t.Error("missing discovery or fallback request")
	}
	if parseEmbed([]byte(`{"type":"photo","url":"https://cdn.example/image.jpg"}`)) == nil || parseEmbed([]byte(`{"type":"rich","html":"short"}`)) != nil {
		t.Fatal("incorrect oembed usability")
	}
}

func TestFeedTarget(t *testing.T) {
	for raw, want := range map[string]string{
		"http://EXAMPLE.com:80/": "https://example.com",
		"https://feeds.example/rss?bridge_completed=true&completed=1&sig=abc%2Fdef": "https://feeds.example/rss?sig=abc%2Fdef",
		"https://feeds.example/rss?completed=1":                                     "https://feeds.example/rss?completed=1",
	} {
		if got := feedTarget(raw); got == nil || got.String() != want {
			t.Errorf("%s normalized to %v, want %s", raw, got, want)
		}
	}
}
