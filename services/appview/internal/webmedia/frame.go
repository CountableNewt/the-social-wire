package webmedia

import (
	"context"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
)

func (s service) frame(w http.ResponseWriter, r *http.Request) error {
	raw := r.URL.Query().Get("url")
	if raw == "" {
		return failure(w, 400, "missing url")
	}
	u := target(raw, false)
	if u == nil {
		return failure(w, 400, "invalid url")
	}
	const timeout = 8 * time.Second
	ctx, cancel := context.WithTimeout(r.Context(), timeout)
	defer cancel()
	headers := map[string]string{"User-Agent": "the-social-wire/embed-frame-probe", "Accept": "*/*"}
	res, err := s.open(ctx, http.MethodHead, u, timeout, headers, 5)
	if err == nil && (res.StatusCode == 405 || res.StatusCode == 501) {
		res.Body.Close()
		headers["Range"] = "bytes=0-0"
		res, err = s.open(ctx, http.MethodGet, u, timeout, headers, 5)
	}
	if err != nil {
		// Let the browser try a real iframe when a publisher blocks probes.
		return httpx.OK(w, map[string]any{"frameable": true, "canonicalUrl": u.String()})
	}
	defer res.Body.Close()
	host, _, _ := strings.Cut(r.Header.Get("X-Forwarded-Host"), ",")
	if strings.TrimSpace(host) == "" {
		host = r.Host
	}
	origin := url.URL{Host: strings.TrimSpace(host)}
	return httpx.OK(w, map[string]any{"frameable": frameable(res.Header, strings.ToLower(origin.Hostname())), "canonicalUrl": res.Request.URL.String()})
}

func frameable(h http.Header, host string) bool {
	first, _, _ := strings.Cut(h.Get("X-Frame-Options"), ",")
	switch strings.ToUpper(strings.TrimSpace(first)) {
	case "DENY", "SAMEORIGIN":
		return false
	}
	policies := h.Values("Content-Security-Policy")
	if len(policies) == 0 {
		policies = h.Values("Content-Security-Policy-Report-Only")
	}
	restricted, allowed := false, false
	for _, policy := range policies {
		for _, directive := range strings.Split(strings.ToLower(policy), ";") {
			fields := strings.Fields(directive)
			if len(fields) < 2 || fields[0] != "frame-ancestors" {
				continue
			}
			restricted = true
			for _, ancestor := range fields[1:] {
				switch ancestor {
				case "'none'":
					return false
				case "'self'":
					continue
				case "*":
					allowed = true
					continue
				}
				ancestor = strings.Trim(ancestor, "'\"")
				if u, err := url.Parse(ancestor); err == nil && (u.Scheme == "https" || u.Scheme == "http") {
					ancestor = u.Hostname()
				}
				ancestor = strings.TrimPrefix(ancestor, ".")
				if ancestor != "" && (host == ancestor || strings.HasSuffix(host, "."+ancestor)) {
					allowed = true
				}
			}
		}
	}
	return !restricted || allowed
}
