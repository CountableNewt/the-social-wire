package personalspace

import (
	"context"
	"encoding/json"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
)

type publicRecordLister interface {
	ListRecords(context.Context, *reqctx.Auth, atproto.ListRecordsParams) ([]atproto.RepoRecord, string, error)
}

// ViewerRecords reads the public repository and includes private-only sidebar
// records left by older clients when the viewer supplied a Space credential.
// Public records win by rkey, and neither source is changed by discovery.
func ViewerRecords(ctx context.Context, public publicRecordLister, viewer, collection string) ([]atproto.RepoRecord, error) {
	var historical []atproto.RepoRecord
	switch collection {
	case atproto.CollectionFolder, atproto.CollectionPublicationPrefs, atproto.CollectionGraphSubscription, atproto.CollectionSkyreaderSubscription:
		if reader := FromContext(ctx, viewer); reader != nil {
			var err error
			if collection == atproto.CollectionSkyreaderSubscription {
				historical, err = legacySubscriptions(ctx, viewer)
			} else {
				historical, err = historicalConfiguration(ctx, reader, collection)
			}
			if err != nil {
				return nil, err
			}
		}
	}
	if public == nil {
		return nil, atproto.ErrRepoUnavailable
	}
	var records []atproto.RepoRecord
	cursor := ""
	seen := map[string]bool{}
	for range 20 {
		page, next, err := public.ListRecords(ctx, nil, atproto.ListRecordsParams{
			Repo: viewer, Collection: collection, Cursor: cursor, Limit: 100, RequireResolvedRepository: true,
		})
		if err != nil {
			return nil, err
		}
		records = append(records, page...)
		if next == "" {
			if len(historical) == 0 {
				return records, nil
			}
			keys := map[string]bool{}
			for _, row := range records {
				keys[atproto.RKeyFromURI(row.URI)] = true
			}
			for _, row := range historical {
				if collection == atproto.CollectionSkyreaderSubscription || !keys[atproto.RKeyFromURI(row.URI)] {
					records = append(records, row)
				}
			}
			return records, nil
		}
		if seen[next] {
			break
		}
		seen[next] = true
		cursor = next
	}
	return nil, atproto.ErrRepoMalformedResponse
}

func historicalConfiguration(ctx context.Context, reader readstate.SpaceJournalRepository, collection string) ([]atproto.RepoRecord, error) {
	var records []atproto.RepoRecord
	cursor := ""
	seen := map[string]bool{}
	for range 400 {
		page, err := reader.ListRecords(ctx, collection, cursor)
		if err != nil {
			return nil, err
		}
		for _, row := range page.Records {
			var value map[string]any
			if json.Unmarshal(row.JSON, &value) != nil || value["$type"] != collection {
				return nil, atproto.ErrRepoMalformedResponse
			}
			records = append(records, atproto.RepoRecord{URI: row.URI, CID: row.CID, Value: value})
		}
		if page.Cursor == "" {
			return records, nil
		}
		if seen[page.Cursor] {
			break
		}
		seen[page.Cursor] = true
		cursor = page.Cursor
	}
	return nil, atproto.ErrRepoMalformedResponse
}
