package reader

import (
	"context"
	"database/sql"
	"encoding/json"
	"slices"
	"strings"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

// prepareBoundaries reads all publication boundaries and existing floors in one
// snapshot query. A publication-by-publication loop creates two HTTP round trips
// per publication on Turso, even when only compact boundaries are being saved.
func prepareBoundaries(ctx context.Context, db rowsQueryer, viewer string, requested []thinstore.PublicationScope, now time.Time) ([]readstate.Boundary, error) {
	requested = slices.Clone(requested)
	slices.SortFunc(requested, func(a, b thinstore.PublicationScope) int { return strings.Compare(a.PublicationID, b.PublicationID) })
	result := make([]readstate.Boundary, 0, len(requested))
	if len(requested) == 0 {
		return result, nil
	}
	type scopeQuery struct {
		Publication string   `json:"publication"`
		Author      string   `json:"author"`
		Keys        []string `json:"keys"`
		AllSites    bool     `json:"allSites"`
	}
	scopes := make([]scopeQuery, len(requested))
	for i, scope := range requested {
		if len(scope.ScopeKeys) == 0 && (scope.PublicationAtURI != nil || len(scope.PublicationScopeAtURIs)+len(scope.PublicationSiteURLs) > 0) {
			return nil, migrationError("legacyScopeUnavailable")
		}
		scopes[i] = scopeQuery{scope.PublicationID, scope.AuthorDID, scope.ScopeKeys, len(scope.ScopeKeys) == 0}
	}
	payload, err := json.Marshal(scopes)
	if err != nil {
		return nil, err
	}
	nowMicros, err := sqlitedb.TimestampMicroseconds(thinstore.CursorTimestamp(now))
	if err != nil {
		return nil, err
	}
	// A single site can seek directly; otherwise dormant feeds sharing an author
	// would scan newer records from every other feed before finding their own.
	rows, err := db.QueryContext(ctx, `WITH requested AS (
		SELECT CAST(key AS INTEGER) AS ordinal, json_extract(value,'$.publication') AS publication,
			json_extract(value,'$.author') AS author, json_extract(value,'$.keys') AS keys,
			json_extract(value,'$.allSites') AS all_sites FROM json_each(?)
	)
	SELECT r.ordinal, ci.uri, ci.created_at, f.read_floor_at, f.read_floor_uri
	FROM requested r
	LEFT JOIN content_items ci ON ci.uri=CASE WHEN json_array_length(r.keys)=1 THEN (
		SELECT c.uri FROM content_items c INDEXED BY idx_content_items_author_site_timestamp_uri
		WHERE c.author_did=r.author AND c.publication_site=json_extract(r.keys,'$[0]') AND c.created_at_us<=?
		ORDER BY `+thinstore.FeedTimestampSQL("c.created_at")+` DESC,c.uri DESC LIMIT 1)
	ELSE (
		SELECT c.uri FROM content_items c WHERE c.author_did=r.author AND c.created_at_us<=?
			AND (r.all_sites OR EXISTS(SELECT 1 FROM json_each(r.keys) WHERE value=c.publication_site))
		ORDER BY `+thinstore.FeedTimestampSQL("c.created_at")+` DESC,c.uri DESC LIMIT 1) END
	LEFT JOIN appview_publication_read_floors f ON f.viewer_did=? AND f.publication_id=r.publication
	ORDER BY r.ordinal`, string(payload), nowMicros, nowMicros, viewer)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var index int
		var entry, at, priorAt sql.NullString
		var priorEntry *string
		if err := rows.Scan(&index, &entry, &at, &priorAt, &priorEntry); err != nil {
			return nil, err
		}
		scope := requested[index]
		boundary := thinstore.ReadWatermarkBoundary{PublicationID: scope.PublicationID, CreatedAt: now}
		if entry.Valid {
			boundary.CreatedAt, err = readstate.ParseDate(at.String)
			if err != nil {
				return nil, err
			}
			boundary.EntryID = &entry.String
		}
		if priorAt.Valid {
			date, err := readstate.ParseDate(priorAt.String)
			if err != nil {
				return nil, err
			}
			prior := thinstore.ReadWatermarkBoundary{PublicationID: scope.PublicationID, CreatedAt: date, EntryID: priorEntry}
			if prior.IsAfter(boundary) {
				boundary = prior
			}
		}
		result = append(result, readstate.Boundary{
			Scope:     readstate.Scope{PublicationID: scope.PublicationID, AuthorDID: scope.AuthorDID, PublicationSiteKeys: scope.ScopeKeys},
			CreatedAt: thinstore.CursorTimestamp(boundary.CreatedAt), EntryID: boundary.EntryID,
		})
	}
	return result, rows.Err()
}
