package ingest

import (
	"context"
	"errors"
	"maps"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

type rssSubscriptionSnapshot struct {
	viewer string
	feeds  map[string]bool
}

type rssSubscriptionContextKey struct{}

// PrepareRSSRefresh authorizes the viewer's public subscriptions once for the
// request, before concurrent feed workers start. Never reuse a PDS DPoP proof
// across these public collection reads or treat a failed read as an empty list.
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
