package podcasts

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
)

// SearchResponse carries library matches or Podcast Index candidates.
type SearchResponse struct {
	Shows      []map[string]any     `json:"shows"`
	Episodes   []map[string]any     `json:"episodes"`
	Candidates []DirectoryCandidate `json:"candidates"`
}

func (s *Service) findPodcasts(w http.ResponseWriter, r *http.Request) error {
	viewer, err := viewerOf(r)
	if err != nil {
		return err
	}
	var input SearchRequest
	if err := httpx.DecodeJSON(r, &input, 16<<10); err != nil {
		return err
	}
	var result SearchResponse
	if stringPtr(input.Scope) == "directory" {
		if s.Directory == nil {
			return httpx.Status(http.StatusServiceUnavailable)
		}
		result, err = s.Directory.Search(r.Context(), input)
	} else {
		result, err = s.searchLibrary(r.Context(), viewer, input)
	}
	switch {
	case errors.Is(err, ErrDirectoryInvalidQuery):
		return httpx.Errorf(http.StatusBadRequest, "Discover Accepts Podcast Names Or Topics. Add Feed URLs Using Add Podcast.")
	case errors.Is(err, ErrDirectoryInvalidRequest):
		return httpx.Errorf(http.StatusBadRequest, "Invalid Podcast Directory Search")
	case errors.Is(err, ErrDirectoryBusy):
		return httpx.Errorf(http.StatusServiceUnavailable, "Podcast Directory Is Busy. Try Again Shortly.")
	case errors.Is(err, ErrDirectoryUnavailable):
		return httpx.Errorf(http.StatusBadGateway, "Podcast Index Is Unavailable. Try Again Shortly.")
	case errors.Is(err, ErrInvalidRequest):
		return httpx.Errorf(http.StatusBadRequest, "Invalid Podcast Search")
	case err != nil:
		return err
	}
	privateCache(w)
	return httpx.OK(w, result)
}

// searchLibrary matches the viewer's enrolled public shows and their recent
// episodes. Private shows are searched on the client, which already holds them.
func (s *Service) searchLibrary(ctx context.Context, viewer string, input SearchRequest) (SearchResponse, error) {
	result := SearchResponse{Shows: []map[string]any{}, Episodes: []map[string]any{}, Candidates: []DirectoryCandidate{}}
	if err := input.Validate(); err != nil {
		return result, err
	}
	limit, kind := 20, "all"
	if input.Limit != nil {
		limit = *input.Limit
	}
	if input.Kind != nil {
		kind = *input.Kind
	}
	rows, err := s.Database.Reader().QueryContext(ctx, `
		SELECT 0,s.show_json FROM podcast_catalog_shows s JOIN podcast_catalog_enrollments v ON v.show_id=s.id
		WHERE v.viewer_did=? AND ?<>'episodes' AND (? IS NULL OR s.id=?)
		UNION ALL
		SELECT * FROM (SELECT 1,e.episode_json FROM podcast_catalog_episodes e JOIN podcast_catalog_enrollments v ON v.show_id=e.show_id
		WHERE v.viewer_did=? AND ?<>'shows' AND (? IS NULL OR e.show_id=?) ORDER BY e.published_at DESC LIMIT 2000)`,
		viewer, kind, input.ShowID, input.ShowID, viewer, kind, input.ShowID, input.ShowID)
	if err != nil {
		return result, err
	}
	defer rows.Close()
	for rows.Next() && len(result.Shows)+len(result.Episodes) < limit {
		var entity int
		var raw string
		if err := rows.Scan(&entity, &raw); err != nil {
			return result, err
		}
		var value map[string]any
		if err := json.Unmarshal([]byte(raw), &value); err != nil || value == nil {
			continue
		}
		title, _ := value["title"].(string)
		if entity == 0 {
			var hosts []Person
			for _, host := range rowArray(value, "hosts") {
				if row, ok := host.(map[string]any); ok {
					if name, ok := row["name"].(string); ok {
						hosts = append(hosts, Person{Name: name})
					}
				}
			}
			if SearchMatches(input.Query, title, rowString(value, "description"), hosts) {
				result.Shows = append(result.Shows, value)
			}
		} else if SearchMatches(input.Query, title, rowString(value, "description"), nil) {
			result.Episodes = append(result.Episodes, value)
		}
	}
	return result, rows.Err()
}
