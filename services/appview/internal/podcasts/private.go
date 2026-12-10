package podcasts

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
)

const privatePrefix = "private-podcast:"

// resolvePrivateShow fetches a viewer-owned (often tokenized) feed for this
// request only. The feed URL comes from the viewer's personal Space and is
// never written to the catalog, logs or enrollment tables. Identifiers are
// bound to the viewer so the same feed cannot be correlated across accounts.
func (s *Service) resolvePrivateRoute(w http.ResponseWriter, r *http.Request) error {
	viewer, err := viewerOf(r)
	if err != nil {
		return err
	}
	var input struct {
		FeedURL string  `json:"feedUrl"`
		Cursor  *string `json:"cursor,omitempty"`
		Limit   *int    `json:"limit,omitempty"`
	}
	if err := httpx.DecodeJSON(r, &input, 8<<10); err != nil {
		return err
	}
	feed := strings.TrimSpace(input.FeedURL)
	if len(feed) > 4096 || !PrivateURLAllowed(feed) {
		return httpx.Errorf(http.StatusBadRequest, "Only HTTPS Podcast Feeds Are Supported")
	}
	result, err := s.fetchRSS(r.Context(), feed, PrivateURLAllowed)
	if err != nil {
		return err
	}
	privatize(viewer, feed, &result)
	sortEpisodes(result.Episodes)
	offset := 0
	if input.Cursor != nil {
		offset, err = strconv.Atoi(*input.Cursor)
		if err != nil || offset < 0 || offset > len(result.Episodes) {
			return httpx.Errorf(http.StatusBadRequest, "Invalid Cursor")
		}
	}
	limit := firstPageSize
	if input.Limit != nil {
		limit = min(max(1, *input.Limit), 100)
	}
	total := len(result.Episodes)
	end := min(total, offset+limit)
	result.Episodes = result.Episodes[offset:end]
	if end < total {
		next := strconv.Itoa(end)
		result.Cursor = &next
	}
	privateCache(w)
	return httpx.OK(w, result)
}

func privatize(viewer, feed string, result *resolveResult) {
	showID := privatePrefix + "show:" + Identity(viewer+"|"+feed)
	visibility := "private"
	result.Show.ID = showID
	result.Show.SourceKind = "private-rss"
	result.Show.FeedURL = nil
	result.Show.SourceURI = nil
	result.Show.Visibility = &visibility
	for index := range result.Episodes {
		episode := &result.Episodes[index]
		identity := stringPtr(episode.Guid)
		if identity == "" {
			identity = episode.AudioURL
		}
		episode.ID = privatePrefix + "episode:" + Identity(viewer+"|"+feed+"|"+identity)
		episode.ShowID = showID
		episode.Visibility = &visibility
		episode.SourceURI = nil
	}
}
