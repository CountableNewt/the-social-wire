package ingest

import (
	"context"
	"encoding/json"
	"errors"
	"maps"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/personalspace"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

type rssSubscriptionSnapshot struct {
	viewer string
	feeds  map[string]bool
}

type rssSubscriptionContextKey struct{}

// PrepareRSSRefresh authorizes the viewer's scoped subscriptions once for the
// request, before concurrent feed workers start. Never reuse a PDS DPoP proof
// across collection reads or treat a failed read as an empty list.
func (s *Service) PrepareRSSRefresh(ctx context.Context, auth *reqctx.Auth) (context.Context, error) {
	feeds, err := s.rssSubscriptions(ctx, auth)
	if err != nil {
		return nil, err
	}
	return context.WithValue(ctx, rssSubscriptionContextKey{}, rssSubscriptionSnapshot{viewer: auth.DID, feeds: feeds}), nil
}

func (s *Service) rssSubscriptions(ctx context.Context, auth *reqctx.Auth) (map[string]bool, error) {
	if auth == nil || auth.DID == "" {
		return nil, errors.New("RSS enrollment requires an authenticated viewer")
	}
	if snapshot, ok := ctx.Value(rssSubscriptionContextKey{}).(rssSubscriptionSnapshot); ok {
		if snapshot.viewer != auth.DID {
			return nil, errors.New("RSS subscription viewer changed")
		}
		// Enrollment removes duplicates locally; workers must not mutate shared state.
		return maps.Clone(snapshot.feeds), nil
	}
	if reader := personalspace.FromContext(ctx, auth.DID); reader != nil {
		feeds := make(map[string]bool)
		cursor := ""
		seen := make(map[string]bool)
		for range 400 {
			page, err := reader.ListRecords(ctx, subscriptionCollection, cursor)
			if err != nil {
				return nil, err
			}
			for _, record := range page.Records {
				var value map[string]any
				if json.Unmarshal(record.JSON, &value) != nil || value["$type"] != subscriptionCollection {
					return nil, atproto.ErrRepoMalformedResponse
				}
				if raw, ok := value["feedUrl"].(string); ok {
					if feed, ok := thinstore.NormalizeFeedURL(raw); ok {
						feeds[feed] = true
					}
				}
			}
			if page.Cursor == "" {
				return feeds, nil
			}
			if seen[page.Cursor] {
				return nil, atproto.ErrRepoMalformedResponse
			}
			seen[page.Cursor] = true
			cursor = page.Cursor
		}
		return nil, atproto.ErrRepoMalformedResponse
	}
	// Once a viewer has switched, a missing request credential must not read
	// a stale public subscription copy or treat its cleanup as an empty list.
	if s.HistoryDB != nil {
		var private bool
		if err := s.HistoryDB.Reader().QueryRowContext(ctx,
			"SELECT EXISTS(SELECT 1 FROM appview_personal_configuration WHERE viewer_did=?)", auth.DID).Scan(&private); err != nil {
			return nil, err
		}
		if private {
			return nil, errors.New("personal Space subscription authorization required")
		}
	}
	if s.Repo == nil {
		return nil, atproto.ErrRepoUnavailable
	}
	feeds := make(map[string]bool)
	seen := make(map[string]bool)
	cursor := ""
	for range 20 {
		rows, next, err := s.Repo.ListRecords(ctx, nil, atproto.ListRecordsParams{
			Repo: auth.DID, Collection: subscriptionCollection, Cursor: cursor, Limit: 100, RequireResolvedRepository: true,
		})
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			if raw, ok := row.Value["feedUrl"].(string); ok {
				if feed, ok := thinstore.NormalizeFeedURL(raw); ok {
					feeds[feed] = true
				}
			}
		}
		if next == "" {
			return feeds, nil
		}
		if seen[next] {
			return nil, atproto.ErrRepoMalformedResponse
		}
		seen[next] = true
		cursor = next
	}
	return nil, atproto.ErrRepoMalformedResponse
}
