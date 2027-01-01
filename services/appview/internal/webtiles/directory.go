package webtiles

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
)

const (
	directoryBaseURL      = "https://appmosphe.re"
	directoryCacheTTL     = 60 * time.Second
	maxDirectoryCacheKeys = 128
	maxDirectoryBodyBytes = 2 << 20 // 2 MiB
	defaultDirectoryLimit = 24
	maxDirectoryLimit     = 50
)

// TileDirectoryItem is a normalized public Web Tile entry from the appmosphe.re index.
type TileDirectoryItem struct {
	URI               string   `json:"uri"`
	DID               string   `json:"did"`
	Handle            string   `json:"handle,omitempty"`
	RKey              string   `json:"rkey"`
	Name              string   `json:"name"`
	Description       string   `json:"description,omitempty"`
	Categories        []string `json:"categories,omitempty"`
	IconURL           string   `json:"iconUrl,omitempty"`
	ScreenshotURL     string   `json:"screenshotUrl,omitempty"`
	FallbackURL       string   `json:"fallbackUrl"`
	AuthorDisplayName string   `json:"authorDisplayName,omitempty"`
	AuthorHandle      string   `json:"authorHandle,omitempty"`
	AuthorAvatarURL   string   `json:"authorAvatarUrl,omitempty"`
	LikeCount         int      `json:"likeCount,omitempty"`
	CreatedAt         string   `json:"createdAt,omitempty"`
}

// TileDirectoryResponse is the paginated output of app.thesocialwire.tile.listTiles.
type TileDirectoryResponse struct {
	Cursor string              `json:"cursor,omitempty"`
	Tiles  []TileDirectoryItem `json:"tiles"`
}

// ListTilesParams scopes a public Web Tiles directory lookup.
type ListTilesParams struct {
	Query    string
	Category string
	Cursor   string
	Limit    int
}

type cachedDirectory struct {
	value   TileDirectoryResponse
	expires time.Time
}

func (s *Service) handleListTiles(w http.ResponseWriter, r *http.Request) error {
	ctx, cancel := context.WithTimeout(r.Context(), fetchTimeout)
	defer cancel()
	if reqctx.ViewerDID(ctx) == "" {
		return tileError(w, http.StatusUnauthorized, "AuthenticationRequired", "Authentication is required")
	}

	q := strings.TrimSpace(r.URL.Query().Get("q"))
	category := strings.TrimSpace(r.URL.Query().Get("category"))
	cursor := strings.TrimSpace(r.URL.Query().Get("cursor"))
	limit := defaultDirectoryLimit
	if rawLimit := strings.TrimSpace(r.URL.Query().Get("limit")); rawLimit != "" {
		parsed, err := strconv.Atoi(rawLimit)
		if err != nil || parsed < 1 || parsed > maxDirectoryLimit {
			return tileError(w, http.StatusBadRequest, "InvalidRequest", "Invalid limit parameter")
		}
		limit = parsed
	}
	if len(q) > 200 || len(category) > 64 || len(cursor) > 512 {
		return tileError(w, http.StatusBadRequest, "InvalidRequest", "Invalid directory query parameter")
	}

	resp, err := s.ListTiles(ctx, ListTilesParams{
		Query:    q,
		Category: category,
		Cursor:   cursor,
		Limit:    limit,
	})
	switch {
	case errors.Is(err, ErrInvalidRequest):
		return tileError(w, http.StatusBadRequest, "InvalidRequest", "Invalid directory query parameter")
	case err != nil:
		return tileError(w, http.StatusBadGateway, "UpstreamUnavailable", "Web Tiles index is temporarily unavailable")
	}
	w.Header().Set("Cache-Control", "private, max-age=60")
	return httpx.OK(w, resp)
}

// ListTiles queries the public appmosphe.re Web Tiles index with SSRF protection,
// singleflight deduplication, and bounded in-memory caching.
func (s *Service) ListTiles(ctx context.Context, params ListTilesParams) (TileDirectoryResponse, error) {
	if params.Limit < 1 || params.Limit > maxDirectoryLimit {
		params.Limit = defaultDirectoryLimit
	}
	targetURL, pageMode, currentPage, err := buildDirectoryURL(params)
	if err != nil {
		return TileDirectoryResponse{}, err
	}

	if cached, ok := s.getCachedDirectory(targetURL); ok {
		return cached, nil
	}

	result := s.dirFlights.DoChan(targetURL, func() (any, error) {
		work, cancel := context.WithTimeout(context.WithoutCancel(ctx), fetchTimeout)
		defer cancel()
		select {
		case s.permits <- struct{}{}:
			defer func() { <-s.permits }()
		case <-work.Done():
			return nil, ErrUpstream
		}

		body, err := s.fetchIndex(work, targetURL)
		if err != nil {
			return nil, err
		}
		parsed, err := parseDirectoryPayload(body, pageMode, currentPage)
		if err != nil {
			return nil, err
		}
		s.putCachedDirectory(targetURL, parsed)
		return parsed, nil
	})

	select {
	case <-ctx.Done():
		return TileDirectoryResponse{}, ErrUpstream
	case done := <-result:
		if done.Err != nil {
			return TileDirectoryResponse{}, done.Err
		}
		return done.Val.(TileDirectoryResponse), nil
	}
}

func buildDirectoryURL(params ListTilesParams) (targetURL string, pageMode bool, currentPage int, err error) {
	if params.Query != "" {
		page := 1
		if params.Cursor != "" {
			p, convErr := strconv.Atoi(params.Cursor)
			if convErr != nil || p < 1 || p > 1000 {
				return "", false, 0, ErrInvalidRequest
			}
			page = p
		}
		q := url.Values{"q": {params.Query}, "page": {strconv.Itoa(page)}}
		return directoryBaseURL + "/api/search?" + q.Encode(), true, page, nil
	}
	if params.Category != "" {
		if !validCategoryToken(params.Category) {
			return "", false, 0, ErrInvalidRequest
		}
		page := 1
		if params.Cursor != "" {
			p, convErr := strconv.Atoi(params.Cursor)
			if convErr != nil || p < 1 || p > 1000 {
				return "", false, 0, ErrInvalidRequest
			}
			page = p
		}
		q := url.Values{"category": {strings.ToLower(params.Category)}, "page": {strconv.Itoa(page)}}
		return directoryBaseURL + "/api/tiles?" + q.Encode(), true, page, nil
	}
	q := url.Values{"limit": {strconv.Itoa(params.Limit)}}
	if params.Cursor != "" {
		q.Set("cursor", params.Cursor)
	}
	return directoryBaseURL + "/api/feed?" + q.Encode(), false, 0, nil
}

func validCategoryToken(category string) bool {
	if category == "" || len(category) > 64 {
		return false
	}
	for i := 0; i < len(category); i++ {
		c := category[i]
		ok := (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_' || c == ' '
		if !ok {
			return false
		}
	}
	return true
}

func defaultFetchIndex(ctx context.Context, targetURL string) ([]byte, error) {
	resp, err := atproto.PublicMedia.Open(ctx, targetURL, fetchTimeout, map[string]string{
		"User-Agent": "the-social-wire/web-tiles-directory",
		"Accept":     "application/json",
	})
	if err != nil {
		return nil, ErrUpstream
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("%w: status %d", ErrUpstream, resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxDirectoryBodyBytes+1))
	if err != nil || int64(len(body)) > maxDirectoryBodyBytes {
		return nil, ErrUpstream
	}
	return body, nil
}

type upstreamDirectoryPayload struct {
	Cursor *string                `json:"cursor"`
	Page   int                    `json:"page"`
	Pages  int                    `json:"pages"`
	Tiles  []upstreamDirectoryRow `json:"tiles"`
}

type upstreamDirectoryRow struct {
	URI         string   `json:"uri"`
	URL         string   `json:"url"`
	DID         string   `json:"did"`
	Handle      string   `json:"handle"`
	RKey        string   `json:"rkey"`
	Name        string   `json:"name"`
	Description string   `json:"description"`
	Categories  []string `json:"categories"`
	Icon        string   `json:"icon"`
	Screenshots []struct {
		URL string `json:"url"`
	} `json:"screenshots"`
	LikeCount int    `json:"likeCount"`
	CreatedAt string `json:"createdAt"`
	Author    *struct {
		Handle      string `json:"handle"`
		DisplayName string `json:"displayName"`
		Avatar      string `json:"avatar"`
	} `json:"author"`
}

func parseDirectoryPayload(body []byte, pageMode bool, currentPage int) (TileDirectoryResponse, error) {
	var raw upstreamDirectoryPayload
	if err := json.Unmarshal(body, &raw); err != nil {
		return TileDirectoryResponse{}, ErrUpstream
	}
	tiles := make([]TileDirectoryItem, 0, len(raw.Tiles))
	for _, row := range raw.Tiles {
		ref, err := ParseReference(row.URI)
		if err != nil {
			continue
		}
		did := strings.TrimSpace(row.DID)
		if !strings.HasPrefix(did, "did:") {
			if strings.HasPrefix(ref.Repo, "did:") {
				did = ref.Repo
			} else {
				continue
			}
		}
		name := trimMax(row.Name, 200)
		if name == "" {
			continue
		}
		fallback := safeHTTPSURL(row.URL)
		if fallback == "" {
			fallback = directoryBaseURL + "/@" + url.PathEscape(did) + "/" + url.PathEscape(ref.RKey)
		}
		screenshotURL := ""
		for _, shot := range row.Screenshots {
			if safe := safeHTTPSURL(shot.URL); safe != "" {
				screenshotURL = safe
				break
			}
		}
		categories := make([]string, 0, min(len(row.Categories), 8))
		for _, cat := range row.Categories {
			clean := trimMax(cat, 48)
			if clean != "" {
				categories = append(categories, clean)
				if len(categories) >= 8 {
					break
				}
			}
		}
		item := TileDirectoryItem{
			URI:           "at://" + did + "/" + CollectionNSID + "/" + ref.RKey,
			DID:           did,
			Handle:        trimMax(row.Handle, 253),
			RKey:          ref.RKey,
			Name:          name,
			Description:   trimMax(row.Description, 600),
			IconURL:       safeHTTPSURL(row.Icon),
			ScreenshotURL: screenshotURL,
			FallbackURL:   fallback,
			LikeCount:     max(0, row.LikeCount),
			CreatedAt:     trimMax(row.CreatedAt, 64),
		}
		if len(categories) > 0 {
			item.Categories = categories
		}
		if row.Author != nil {
			item.AuthorDisplayName = trimMax(row.Author.DisplayName, 200)
			item.AuthorHandle = trimMax(row.Author.Handle, 253)
			item.AuthorAvatarURL = safeHTTPSURL(row.Author.Avatar)
		}
		tiles = append(tiles, item)
	}

	nextCursor := ""
	if pageMode {
		if raw.Pages > 0 && currentPage < raw.Pages {
			nextCursor = strconv.Itoa(currentPage + 1)
		}
	} else if raw.Cursor != nil {
		nextCursor = strings.TrimSpace(*raw.Cursor)
	}
	return TileDirectoryResponse{Cursor: nextCursor, Tiles: tiles}, nil
}

func safeHTTPSURL(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || len(trimmed) > 2048 {
		return ""
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed.Scheme != "https" || parsed.Hostname() == "" || parsed.User != nil {
		return ""
	}
	return parsed.String()
}

func (s *Service) getCachedDirectory(key string) (TileDirectoryResponse, bool) {
	s.dirMu.Lock()
	defer s.dirMu.Unlock()
	if s.dirCache == nil {
		return TileDirectoryResponse{}, false
	}
	entry, ok := s.dirCache[key]
	if !ok || time.Now().After(entry.expires) {
		delete(s.dirCache, key)
		return TileDirectoryResponse{}, false
	}
	return entry.value, true
}

func (s *Service) putCachedDirectory(key string, val TileDirectoryResponse) {
	s.dirMu.Lock()
	defer s.dirMu.Unlock()
	if s.dirCache == nil {
		s.dirCache = make(map[string]cachedDirectory)
	}
	if len(s.dirCache) >= maxDirectoryCacheKeys {
		clear(s.dirCache)
	}
	s.dirCache[key] = cachedDirectory{value: val, expires: time.Now().Add(directoryCacheTTL)}
}
