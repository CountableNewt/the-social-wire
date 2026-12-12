// Package webmedia serves bounded, public publisher probes for the web client.
package webmedia

import (
	"context"
	"errors"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
)

type fetcher interface {
	OpenMethod(context.Context, string, string, time.Duration, map[string]string) (*http.Response, error)
}
type service struct{ media fetcher }

// Register keeps the existing same-origin browser contracts outside OAuth.
func Register(router *httpx.Router) {
	service{atproto.PublicMedia}.register(router)
}

func (s service) register(router *httpx.Router) {
	router.Get("/api/bluesky-card-thumb", s.image)
	router.Get("/api/rss-feed", s.branding)
	router.Get("/api/embed-frame", s.frame)
	router.Get("/api/oembed", s.oembed)
}

func failure(w http.ResponseWriter, status int, message string) error {
	return httpx.JSON(w, status, map[string]string{"error": message})
}

func target(raw string, promoteHTTP bool) *url.URL {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.User != nil || u.Hostname() == "" {
		return nil
	}
	if promoteHTTP && u.Scheme == "http" {
		if u.Port() == "80" {
			u.Host = strings.TrimSuffix(u.Host, ":80")
		}
		u.Scheme = "https"
	}
	if u.Scheme != "https" {
		return nil
	}
	u.Host = strings.ToLower(strings.TrimSuffix(u.Host, ":443"))
	host := strings.TrimSuffix(u.Hostname(), ".")
	if host == "localhost" || strings.HasSuffix(host, ".localhost") || strings.HasSuffix(host, ".internal") || strings.HasSuffix(host, ".local") || strings.HasSuffix(host, ".lan") {
		return nil
	}
	if ip, err := netip.ParseAddr(host); err == nil {
		if _, ok := atproto.PreferredPublicAddress([]string{ip.String()}); !ok {
			return nil
		}
	}
	if u.Path == "" {
		u.Path = "/"
	}
	return u
}

var errRedirect = errors.New("invalid redirect")

// Every hop goes through PublicMedia, including provider-discovered endpoints.
// No browser credentials or incoming request headers are forwarded.
func (s service) open(ctx context.Context, method string, u *url.URL, timeout time.Duration, headers map[string]string, redirects int) (*http.Response, error) {
	for hop := 0; ; hop++ {
		res, err := s.media.OpenMethod(ctx, method, u.String(), timeout, headers)
		if err != nil {
			return nil, err
		}
		switch res.StatusCode {
		case 301, 302, 303, 307, 308:
			next, err := res.Location()
			res.Body.Close()
			if err != nil || hop >= redirects {
				return nil, errRedirect
			}
			u = target(next.String(), false)
			if u == nil {
				return nil, atproto.ErrPublicTargetInvalid
			}
		default:
			return res, nil
		}
	}
}
