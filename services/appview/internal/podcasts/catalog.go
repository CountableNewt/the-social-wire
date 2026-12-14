package podcasts

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
)

const maxSubscriptions = 500

type subscriptionInput struct {
	ShowID  string `json:"showId"`
	FeedURL string `json:"feedUrl,omitempty"`
}

// putSubscriptions replaces the public shows this viewer wants kept fresh and
// returns their current catalog rows. Unknown shows are reported so the client
// can resolve them from the feed URL stored in its personal Space.
func (s *Service) putSubscriptions(w http.ResponseWriter, r *http.Request) error {
	viewer, err := viewerOf(r)
	if err != nil {
		return err
	}
	var input struct {
		Subscriptions []subscriptionInput `json:"subscriptions"`
	}
	if err := httpx.DecodeJSON(r, &input, 512<<10); err != nil {
		return err
	}
	if len(input.Subscriptions) > maxSubscriptions {
		return httpx.Errorf(http.StatusBadRequest, "Too Many Podcast Subscriptions")
	}
	ids := make([]string, 0, len(input.Subscriptions))
	for _, item := range input.Subscriptions {
		id := strings.TrimSpace(item.ShowID)
		if id == "" || len(id) > 2048 || strings.HasPrefix(id, privatePrefix) {
			return httpx.Errorf(http.StatusBadRequest, "Invalid Podcast Subscription")
		}
		ids = append(ids, id)
	}
	requested, err := json.Marshal(ids)
	if err != nil {
		return err
	}
	shows := []json.RawMessage{}
	missing := []string{}
	now := s.unixNow()
	ctx := r.Context()
	err = s.Database.Write(ctx, func(tx *sql.Tx) error {
		// Keep the first occurrence of each canonical show, but report every
		// missing identifier in request order. Only transfer each show JSON once.
		canonical := make([]string, 0, len(ids))
		if len(ids) > 0 {
			rows, err := tx.QueryContext(ctx, subscriptionShowsSQL, string(requested))
			if err != nil {
				return err
			}
			defer rows.Close()
			for rows.Next() {
				var index int
				var showID, raw sql.NullString
				if err := rows.Scan(&index, &showID, &raw); err != nil {
					return err
				}
				if !showID.Valid {
					missing = append(missing, ids[index])
					continue
				}
				canonical = append(canonical, showID.String)
				shows = append(shows, json.RawMessage(raw.String))
			}
			if err := rows.Err(); err != nil {
				return err
			}
		}
		keep, err := json.Marshal(canonical)
		if err != nil {
			return err
		}
		if len(canonical) > 0 {
			if _, err := tx.ExecContext(ctx, `INSERT INTO podcast_catalog_enrollments(viewer_did,show_id,updated_at)
				SELECT ?,value,? FROM json_each(?) WHERE true
				ON CONFLICT(viewer_did,show_id) DO UPDATE SET updated_at=excluded.updated_at`, viewer, now, string(keep)); err != nil {
				return err
			}
		}
		_, err = tx.ExecContext(ctx, `DELETE FROM podcast_catalog_enrollments WHERE viewer_did=? AND show_id NOT IN(SELECT value FROM json_each(?))`, viewer, string(keep))
		return err
	})
	if err != nil {
		return err
	}
	privateCache(w)
	return httpx.OK(w, map[string]any{"shows": shows, "missing": missing})
}

const subscriptionShowsSQL = `WITH resolved AS MATERIALIZED (
	SELECT requested.key AS ordinal, (
		SELECT id FROM podcast_catalog_shows
		WHERE id=requested.value OR feed_url=requested.value OR source_uri=requested.value
			OR id=(SELECT canonical_id FROM podcast_catalog_aliases WHERE alias=requested.value AND entity_kind='show')
		LIMIT 1
	) AS show_id FROM json_each(?) requested
), selected AS (
	SELECT min(ordinal) AS first_index, show_id FROM resolved
	GROUP BY show_id, CASE WHEN show_id IS NULL THEN ordinal END
)
SELECT selected.first_index, selected.show_id, s.show_json FROM selected
LEFT JOIN podcast_catalog_shows s ON s.id=selected.show_id
ORDER BY selected.first_index`

// episodes pages one public show, or returns specific public episodes (for a
// queue or listening history) in the requested order.
func (s *Service) episodes(w http.ResponseWriter, r *http.Request) error {
	if _, err := viewerOf(r); err != nil {
		return err
	}
	query := r.URL.Query()
	privateCache(w)
	if ids := query["episodeIds"]; len(ids) > 0 {
		if len(ids) > 100 {
			return httpx.Errorf(http.StatusBadRequest, "Too Many Episodes")
		}
		items := []json.RawMessage{}
		for _, id := range ids {
			raw, err := s.loadEpisode(r.Context(), id)
			if errors.Is(err, sql.ErrNoRows) {
				continue
			}
			if err != nil {
				return err
			}
			items = append(items, raw)
		}
		return httpx.OK(w, map[string]any{"episodes": items})
	}
	show := query.Get("showId")
	if show == "" || len(show) > 2048 {
		return httpx.Errorf(http.StatusBadRequest, "A Show Is Required")
	}
	limit, err := strconv.Atoi(query.Get("limit"))
	if err != nil {
		limit = firstPageSize
	}
	limit = min(max(1, limit), 100)
	cursor := query.Get("cursor")
	db := s.Database.Reader()
	var canonical string
	err = db.QueryRowContext(r.Context(), `SELECT id FROM podcast_catalog_shows WHERE id=? OR feed_url=? OR source_uri=?
		OR id=(SELECT canonical_id FROM podcast_catalog_aliases WHERE alias=? AND entity_kind='show') LIMIT 1`, show, show, show, show).Scan(&canonical)
	if errors.Is(err, sql.ErrNoRows) {
		return httpx.ErrNotFound
	}
	if err != nil {
		return err
	}
	rows, err := db.QueryContext(r.Context(), `SELECT id,episode_json FROM podcast_catalog_episodes
		WHERE show_id=? AND (?='' OR (published_at,id)<(SELECT published_at,id FROM podcast_catalog_episodes WHERE id=? AND show_id=?))
		ORDER BY published_at DESC,id DESC LIMIT ?`, canonical, cursor, cursor, canonical, limit)
	if err != nil {
		return err
	}
	defer rows.Close()
	items := []json.RawMessage{}
	last := ""
	for rows.Next() {
		var id, raw string
		if err := rows.Scan(&id, &raw); err != nil {
			return err
		}
		items = append(items, json.RawMessage(raw))
		last = id
	}
	if err := rows.Err(); err != nil {
		return err
	}
	result := map[string]any{"episodes": items}
	if len(items) == limit {
		result["cursor"] = last
	}
	return httpx.OK(w, result)
}

func (s *Service) loadEpisode(ctx context.Context, id string) (json.RawMessage, error) {
	var raw string
	err := s.Database.Reader().QueryRowContext(ctx, `SELECT episode_json FROM podcast_catalog_episodes WHERE id=?
		OR id=(SELECT canonical_id FROM podcast_catalog_aliases WHERE alias=? AND entity_kind='episode') LIMIT 1`, id, id).Scan(&raw)
	return json.RawMessage(raw), err
}
