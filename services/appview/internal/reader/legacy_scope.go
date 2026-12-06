package reader

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

// A sidebar rebuild can remove a scope while retaining its historical read floor.
// Only author-wide and canonical RSS IDs encode the complete original predicate.
func legacyScopeFromID(id string) (readstate.Scope, bool) {
	if atproto.IsValidDID(id) && !strings.ContainsAny(id, "/?# \t\r\n") && id != atproto.RSSAuthorDID {
		return readstate.Scope{PublicationID: id, AuthorDID: id, PublicationSiteKeys: []string{}}, true
	}
	if encoded, ok := strings.CutPrefix(id, atproto.RSSPublicationPrefix); ok {
		value, err := atproto.DecodeBase64URL(encoded)
		feed, valid := thinstore.NormalizeFeedURL(string(value))
		if err == nil && valid && feed == string(value) && atproto.EncodeBase64URL(value) == encoded {
			return readstate.Scope{PublicationID: id, AuthorDID: atproto.RSSAuthorDID, PublicationSiteKeys: thinstore.PublicationSiteKeys(nil, nil, []string{feed})}, true
		}
	}
	return readstate.Scope{}, false
}

// Include recovered floors in the same overlap check as live sidebar scopes.
func missingLegacyScopes(ctx context.Context, tx *sql.Tx, viewer string) (string, error) {
	rows, err := tx.QueryContext(ctx, `SELECT f.publication_id FROM appview_publication_read_floors f
		WHERE f.viewer_did=? AND NOT EXISTS (SELECT 1 FROM appview_publication_scopes ps
			WHERE ps.viewer_did=f.viewer_did AND ps.publication_id=f.publication_id)`, viewer)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	fallbacks := []readstate.Scope{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return "", err
		}
		scope, ok := legacyScopeFromID(id)
		if !ok {
			return "", migrationError("legacyScopeUnavailable")
		}
		fallbacks = append(fallbacks, scope)
	}
	if err := rows.Err(); err != nil {
		return "", err
	}
	raw, err := json.Marshal(fallbacks)
	return string(raw), err
}
