package reader

import (
	"context"
	"encoding/json"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

func counts(ctx context.Context, db rowsQueryer, viewer string, scopes []thinstore.PublicationScope) (map[string]int, error) {
	result := make(map[string]int, len(scopes))
	if len(scopes) == 0 {
		return result, nil
	}
	matched, migrated, err := readerScopeSnapshot(ctx, db, viewer, scopes)
	if err != nil {
		return nil, err
	}
	return countMatchedScopes(ctx, db, viewer, scopes, matched, migrated)
}

func countMatchedScopes(ctx context.Context, db rowsQueryer, viewer string, scopes []thinstore.PublicationScope, matched []feedMatch, migrated bool) (map[string]int, error) {
	result := make(map[string]int, len(scopes))
	if len(scopes) == 0 {
		return result, nil
	}
	for _, scope := range scopes {
		result[scope.PublicationID] = 0
	}
	scopeJSON, err := json.Marshal(matched)
	if err != nil {
		return nil, err
	}
	query, args := unreadCountsQuery(scopeJSON, migrated, viewer, thinstore.CursorTimestamp(time.Now()))
	rows, err := db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var count int
		if err := rows.Scan(&id, &count); err != nil {
			return nil, err
		}
		result[id] = count
	}
	return result, rows.Err()
}
