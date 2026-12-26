package podcasts

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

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
	ctx := r.Context()
	now := s.unixNow()
	snapshot, err := readSubscriptions(ctx, s.Database.Reader(), viewer, string(requested), ids, now)
	if err != nil {
		return err
	}
	if !snapshot.current {
		err = s.Database.Write(ctx, func(tx *sql.Tx) error {
			keep, err := json.Marshal(snapshot.canonical)
			if err != nil {
				return err
			}
			if len(snapshot.canonical) > 0 {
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
	}
	privateCache(w)
	return httpx.OK(w, map[string]any{"shows": snapshot.shows, "missing": snapshot.missing})
}

type subscriptionSnapshot struct {
	canonical []string
	shows     []json.RawMessage
	missing   []string
	current   bool
}

// A library load should not wait for a catalog writer. Read the requested
// shows and viewer enrollments in a single snapshot. Renew unchanged sets
// once a day, well within the 90-day enrollment lifetime.
func readSubscriptions(ctx context.Context, db *sql.DB, viewer, requested string, ids []string, now float64) (subscriptionSnapshot, error) {
	result := subscriptionSnapshot{canonical: make([]string, 0, len(ids)), shows: []json.RawMessage{}, missing: []string{}, current: true}
	rows, err := db.QueryContext(ctx, subscriptionShowsSQL, requested, viewer, viewer)
	if err != nil {
		return result, err
	}
	defer rows.Close()
	var enrolled int
	for rows.Next() {
		var index sql.NullInt64
		var id, raw sql.NullString
		var updated sql.NullFloat64
		if err := rows.Scan(&index, &id, &raw, &updated, &enrolled); err != nil {
			return result, err
		}
		if !index.Valid {
			continue // Empty request: the count still detects removals.
		}
		if !id.Valid {
			result.missing = append(result.missing, ids[index.Int64])
			continue
		}
		result.canonical = append(result.canonical, id.String)
		result.shows = append(result.shows, json.RawMessage(raw.String))
		if !updated.Valid || updated.Float64 <= now-(24*time.Hour).Seconds() {
			result.current = false
		}
	}
	result.current = result.current && len(result.canonical) == enrolled
	return result, rows.Err()
}

// Resolve with indexed point lookups, keeping the first canonical occurrence
// but reporting every unknown identifier in request order.
const subscriptionShowsSQL = `WITH resolved AS MATERIALIZED (
	SELECT requested.key AS ordinal, coalesce(
		(SELECT id FROM podcast_catalog_shows WHERE id=requested.value),
		(SELECT id FROM podcast_catalog_shows WHERE feed_url=requested.value),
		(SELECT id FROM podcast_catalog_shows WHERE source_uri=requested.value),
		(SELECT s.id FROM podcast_catalog_aliases a JOIN podcast_catalog_shows s ON s.id=a.canonical_id
		 WHERE a.alias=requested.value AND a.entity_kind='show')
	) AS show_id FROM json_each(?) requested
), selected AS (
	SELECT min(ordinal) AS first_index, show_id FROM resolved
	GROUP BY show_id, CASE WHEN show_id IS NULL THEN ordinal END
)
SELECT selected.first_index, selected.show_id, s.show_json, e.updated_at, viewer.total
FROM (SELECT count(*) AS total FROM podcast_catalog_enrollments WHERE viewer_did=?) viewer
LEFT JOIN selected ON true
LEFT JOIN podcast_catalog_shows s ON s.id=selected.show_id
LEFT JOIN podcast_catalog_enrollments e ON e.viewer_did=? AND e.show_id=selected.show_id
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
