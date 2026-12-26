package podcasts

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// Only exact, validated public feed URLs may use the shared catalog. Failed
// refreshes also update refreshed_at, so exclude them even inside the poll window.
func (s *Service) freshRSSPage(ctx context.Context, feed string) (resolveResult, bool, error) {
	var page resolveResult
	var raw string
	since := s.unixNow() - refreshInterval.Seconds()
	db := s.Database.Reader()
	err := db.QueryRowContext(ctx, `SELECT show_json FROM podcast_catalog_shows
		WHERE feed_url=? AND failures=0 AND refreshed_at>?`, feed, since).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return page, false, nil
	}
	if err != nil {
		return page, false, err
	}
	if err = json.Unmarshal([]byte(raw), &page.Show); err != nil {
		return page, false, err
	}
	page, err = firstCatalogPage(ctx, db, page)
	return page, len(page.Episodes) > 0, err
}

// Read the canonical order used by getEpisodes. A publisher may repeat GUIDs
// or drop older items while the catalog retains the full history.
func firstCatalogPage(ctx context.Context, db *sql.DB, page resolveResult) (resolveResult, error) {
	page.Episodes = []Episode{}
	page.Cursor = nil
	var raw string
	rows, err := db.QueryContext(ctx, `SELECT episode_json FROM podcast_catalog_episodes
		WHERE show_id=? ORDER BY published_at DESC,id DESC LIMIT ?`, page.Show.ID, firstPageSize+1)
	if err != nil {
		return page, err
	}
	defer rows.Close()
	for rows.Next() {
		if len(page.Episodes) == firstPageSize {
			page.Cursor = &page.Episodes[firstPageSize-1].ID
			break
		}
		var episode Episode
		if err = rows.Scan(&raw); err != nil {
			return page, err
		}
		if err = json.Unmarshal([]byte(raw), &episode); err != nil {
			return page, err
		}
		page.Episodes = append(page.Episodes, episode)
	}
	return page, rows.Err()
}
