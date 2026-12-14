package podcasts

import (
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
)

// chapters loads a Podcasting 2.0 chapters document on demand. Clients call it
// only when an episode is opened, so listing pages never fan out fetches.
func (s *Service) chapters(w http.ResponseWriter, r *http.Request) error {
	if _, err := viewerOf(r); err != nil {
		return err
	}
	query := r.URL.Query()
	target := query.Get("url")
	if len(target) > 4096 || !PrivateURLAllowed(target) {
		return httpx.Errorf(http.StatusBadRequest, "Invalid Chapters URL")
	}
	var duration *float64
	if raw := query.Get("durationSeconds"); raw != "" {
		value, err := strconv.ParseFloat(raw, 64)
		if err != nil || value <= 0 {
			return httpx.Errorf(http.StatusBadRequest, "Invalid Duration")
		}
		duration = &value
	}
	body, err := s.media().Fetch(r.Context(), target, atproto.FetchOptions{MaximumBytes: 2 << 20, Timeout: 8 * time.Second, ValidateURL: PrivateURLAllowed})
	if err != nil {
		return httpx.Errorf(http.StatusBadGateway, "Chapters Could Not Be Loaded")
	}
	privateCache(w)
	base, _ := url.Parse(target)
	return httpx.OK(w, map[string]any{"chapters": parseChapterDocument(body, duration, base)})
}

// transcript loads and parses a published transcript document on demand.
func (s *Service) transcript(w http.ResponseWriter, r *http.Request) error {
	if _, err := viewerOf(r); err != nil {
		return err
	}
	query := r.URL.Query()
	target, kind := query.Get("url"), strings.ToLower(query.Get("type"))
	if len(target) > 4096 || len(kind) > 128 || !PrivateURLAllowed(target) {
		return httpx.Errorf(http.StatusBadRequest, "Invalid Transcript URL")
	}
	if kind == "" {
		kind = "text/plain"
	}
	body, err := s.media().Fetch(r.Context(), target, atproto.FetchOptions{MaximumBytes: 8 << 20, Timeout: 15 * time.Second, ValidateURL: PrivateURLAllowed})
	if err != nil {
		return httpx.Errorf(http.StatusBadGateway, "Transcript Could Not Be Loaded")
	}
	text, cues := ParseTranscript(body, kind)
	privateCache(w)
	return httpx.OK(w, map[string]any{"text": text, "cues": cues})
}
