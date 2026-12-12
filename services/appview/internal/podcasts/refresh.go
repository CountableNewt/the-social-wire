package podcasts

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"time"
)

const (
	refreshInterval    = 90 * time.Minute
	refreshBatch       = 24
	refreshConcurrency = 4
	enrollmentLifetime = 90 * 24 * time.Hour
	maxBackoffFailures = 6
)

// RefreshDue re-reads the public shows that enrolled viewers still follow,
// oldest first. It is bounded per run so a single maintenance dispatch stays
// well inside the serverless time and CPU budget, and it forgets enrollments
// that no client has reported for ninety days.
func (s *Service) RefreshDue(ctx context.Context) error {
	now := s.now()
	cutoff := float64(now.Add(-enrollmentLifetime).UnixMicro()) / 1e6
	if _, err := s.Database.ExecContext(ctx, `DELETE FROM podcast_catalog_enrollments WHERE updated_at<?`, cutoff); err != nil {
		return err
	}
	due := float64(now.Add(-refreshInterval).UnixMicro()) / 1e6
	rows, err := s.Database.Reader().QueryContext(ctx, `SELECT s.id,s.source_kind,coalesce(s.feed_url,''),coalesce(s.source_uri,''),s.failures
		FROM podcast_catalog_shows s
		WHERE EXISTS(SELECT 1 FROM podcast_catalog_enrollments e WHERE e.show_id=s.id)
		AND s.refreshed_at < ? - (min(s.failures,?) * 3600)
		ORDER BY s.refreshed_at,s.id LIMIT ?`, due, maxBackoffFailures, refreshBatch)
	if err != nil {
		return err
	}
	type target struct{ id, kind, feed, source string }
	targets := []target{}
	for rows.Next() {
		var item target
		var failures int
		if err := rows.Scan(&item.id, &item.kind, &item.feed, &item.source, &failures); err != nil {
			rows.Close()
			return err
		}
		targets = append(targets, item)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return err
	}
	work := make(chan target)
	var group sync.WaitGroup
	for range refreshConcurrency {
		group.Go(func() {
			for item := range work {
				s.refreshOne(ctx, item.id, item.kind, item.feed, item.source)
			}
		})
	}
	for _, item := range targets {
		if ctx.Err() != nil {
			break
		}
		work <- item
	}
	close(work)
	group.Wait()
	return ctx.Err()
}

func (s *Service) refreshOne(ctx context.Context, id, kind, feed, source string) {
	fetch, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	var result resolveResult
	var err error
	switch {
	case kind == "atproto" && source != "":
		result, err = s.resolveProtocol(fetch, source)
	case feed != "" && publicRSSAllowed(feed):
		result, err = s.fetchRSS(fetch, feed, publicRSSAllowed)
	default:
		err = errors.New("podcast show has no refreshable source")
	}
	if err == nil {
		err = s.savePublicCatalog(ctx, &result)
	}
	if err != nil && ctx.Err() == nil {
		_, _ = s.Database.ExecContext(ctx, `UPDATE podcast_catalog_shows SET refreshed_at=?,failures=failures+1 WHERE id=?`, s.unixNow(), id)
	}
}

// CatalogShow returns one catalog show for tests and diagnostics.
func (s *Service) CatalogShow(ctx context.Context, id string) (Show, error) {
	var raw string
	if err := s.Database.Reader().QueryRowContext(ctx, `SELECT show_json FROM podcast_catalog_shows WHERE id=?`, id).Scan(&raw); err != nil {
		return Show{}, err
	}
	var show Show
	return show, json.Unmarshal([]byte(raw), &show)
}
