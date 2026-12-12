package webmedia

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
)

func (s service) image(w http.ResponseWriter, r *http.Request) error {
	query := r.URL.Query()
	u := target(query.Get("url"), false)
	if u == nil {
		return failure(w, 400, "invalid_url")
	}
	original := query.Get("purpose") == "original"
	limit, redirects := int64(1_000_000), 5
	if original {
		limit, redirects = 10_000_000, 3
	}
	const timeout = 15 * time.Second
	ctx, cancel := context.WithTimeout(r.Context(), timeout)
	defer cancel()
	res, err := s.open(ctx, http.MethodGet, u, timeout, map[string]string{
		"Accept":     "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8,*/*;q=0.1",
		"User-Agent": "The Social Wire image fetcher",
	}, redirects)
	if errors.Is(err, atproto.ErrPublicTargetInvalid) {
		return failure(w, 400, "invalid_redirect")
	}
	if errors.Is(err, errRedirect) {
		return failure(w, 502, "invalid_redirect")
	}
	if err != nil {
		return failure(w, 502, "fetch_failed")
	}
	defer res.Body.Close()
	if res.StatusCode/100 != 2 {
		return failure(w, 502, "fetch_failed")
	}
	mime, _, _ := strings.Cut(res.Header.Get("Content-Type"), ";")
	mime = strings.ToLower(strings.TrimSpace(mime))
	if !strings.HasPrefix(mime, "image/") {
		return failure(w, 415, "not_image")
	}
	if res.ContentLength > limit {
		return failure(w, 413, "too_large")
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if err != nil {
		return failure(w, 502, "fetch_failed")
	}
	if int64(len(body)) > limit {
		return failure(w, 413, "too_large")
	}
	w.Header().Set("Cache-Control", "public, max-age=3600")
	w.Header().Set("Content-Type", mime)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
	if !original {
		w.Header().Set("Content-Length", strconv.Itoa(len(body)))
		_, err = w.Write(body)
		return err
	}
	// Flush bounded chunks so originals above the buffered Function limit work.
	for len(body) > 0 {
		n := min(len(body), 64<<10)
		if _, err := w.Write(body[:n]); err != nil {
			return err
		}
		if f, ok := w.(http.Flusher); ok {
			f.Flush()
		}
		body = body[n:]
	}
	return nil
}
