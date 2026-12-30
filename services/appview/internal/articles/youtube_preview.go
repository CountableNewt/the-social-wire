package articles

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
)

func (s *resolver) youtubeFallback(ctx context.Context, key string) (linkPreview, bool, error) {
	if s.youtubeOEmbed == nil || ctx.Err() != nil {
		return linkPreview{}, false, nil
	}
	videoID := youtubeVideoID(key)
	if videoID == "" {
		return linkPreview{}, false, nil
	}
	value, err := s.youtubeOEmbed(ctx, videoID)
	if err != nil {
		return linkPreview{}, true, err
	}
	value.URL = key
	return value, true, nil
}

func needsYouTubeFallback(value linkPreview) bool {
	if value.Image != "" {
		return false
	}
	if value.Title == "" && value.Description == "" {
		return true
	}
	switch strings.ToLower(strings.TrimSpace(value.Title)) {
	case "", "youtube", "- youtube", "before you continue to youtube":
		return true
	default:
		return false
	}
}

func youtubeVideoID(raw string) string {
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Scheme != "https" || parsed.Port() != "" || parsed.User != nil {
		return ""
	}
	host := strings.ToLower(parsed.Hostname())
	var id string
	switch host {
	case "youtu.be":
		trimmed := strings.TrimSuffix(strings.TrimPrefix(parsed.Path, "/"), "/")
		if !strings.Contains(trimmed, "/") {
			id = trimmed
		}
	case "youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com":
		if parsed.Path == "/watch" {
			id = parsed.Query().Get("v")
		} else {
			trimmed := strings.TrimSuffix(strings.TrimPrefix(parsed.Path, "/"), "/")
			prefix, rest, ok := strings.Cut(trimmed, "/")
			if ok && (prefix == "shorts" || prefix == "live" || prefix == "embed") && !strings.Contains(rest, "/") {
				id = rest
			}
		}
	default:
		return ""
	}
	if !isYouTubeVideoID(id) {
		return ""
	}
	return id
}

func isYouTubeVideoID(id string) bool {
	if len(id) != 11 {
		return false
	}
	for i := range len(id) {
		c := id[i]
		isLetter := (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')
		isDigit := c >= '0' && c <= '9'
		if !isLetter && !isDigit && c != '-' && c != '_' {
			return false
		}
	}
	return true
}

func loadYouTubeOEmbed(ctx context.Context, videoID string) (linkPreview, error) {
	if !isYouTubeVideoID(videoID) {
		return linkPreview{}, invalidURL
	}
	endpoint := "https://www.youtube.com/oembed?format=json&url=" + url.QueryEscape("https://www.youtube.com/watch?v="+videoID)
	response, err := atproto.PublicMedia.Open(ctx, endpoint, 8*time.Second, map[string]string{"Accept": "application/json"})
	if err != nil {
		return linkPreview{}, err
	}
	defer response.Body.Close()
	switch response.StatusCode {
	case http.StatusBadRequest, http.StatusUnauthorized, http.StatusForbidden, http.StatusNotFound:
		return linkPreview{}, missingArticle
	case http.StatusOK:
	default:
		return linkPreview{}, &pageFailure{"youtube_oembed_status", response.StatusCode}
	}
	const limit = 64 << 10
	body, err := io.ReadAll(io.LimitReader(response.Body, limit+1))
	if err != nil {
		return linkPreview{}, &pageFailure{"youtube_oembed_read", response.StatusCode}
	}
	if len(body) > limit {
		return linkPreview{}, &pageFailure{"youtube_oembed_limit", response.StatusCode}
	}
	return parseYouTubeOEmbed(body)
}

func parseYouTubeOEmbed(body []byte) (linkPreview, error) {
	var payload struct {
		Title        string `json:"title"`
		AuthorName   string `json:"author_name"`
		ProviderName string `json:"provider_name"`
		ThumbnailURL string `json:"thumbnail_url"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return linkPreview{}, unavailable
	}
	base, _ := url.Parse("https://www.youtube.com/")
	value := linkPreview{
		Title:       clip(payload.Title, maxPreviewTitleRunes),
		Description: clip(payload.AuthorName, maxPreviewDescriptionRunes),
		Image:       httpsImageURL(base, payload.ThumbnailURL),
		SiteName:    clip(firstNonEmpty(payload.ProviderName, "YouTube"), maxPreviewSiteNameRunes),
	}
	if value.Title == "" && value.Description == "" && value.Image == "" {
		return linkPreview{}, missingArticle
	}
	return value, nil
}
