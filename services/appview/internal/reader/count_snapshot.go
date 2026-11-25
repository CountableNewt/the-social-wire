package reader

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

// readerScopeSnapshot combines the authority fence and candidate site discovery.
// Callers must keep this snapshot and its dependent reads in one transaction.
func readerScopeSnapshot(ctx context.Context, db rowsQueryer, viewer string, scopes []thinstore.PublicationScope) ([]feedMatch, bool, error) {
	if len(scopes) == 0 {
		return nil, false, nil
	}
	authors := map[string]bool{}
	for _, scope := range scopes {
		if scope.PublicationAtURI != nil || len(scope.PublicationScopeAtURIs)+len(scope.PublicationSiteURLs) > 0 {
			authors[scope.AuthorDID] = true
		}
	}
	ids := make([]string, 0, len(authors))
	for author := range authors {
		ids = append(ids, author)
	}
	raw, _ := json.Marshal(ids)
	rows, err := db.QueryContext(ctx, `SELECT 0 AS phase,COALESCE(a.manifest_cid IS NOT NULL,0),COALESCE(a.projection_ready,0),NULL,NULL
 FROM (SELECT 1) LEFT JOIN appview_pds_read_state_authority a ON a.viewer_did=?
 UNION ALL SELECT DISTINCT 1,NULL,NULL,author_did,publication_site FROM content_items
 WHERE author_did IN (SELECT value FROM json_each(?)) AND publication_site IS NOT NULL`, viewer, string(raw))
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()
	byAuthor := map[string][]string{}
	var migrated, ready bool
	for rows.Next() {
		var phase int
		var m, r sql.NullBool
		var author, site sql.NullString
		if err := rows.Scan(&phase, &m, &r, &author, &site); err != nil {
			return nil, false, err
		}
		if phase == 0 {
			migrated, ready = m.Bool, r.Bool
		} else {
			byAuthor[author.String] = append(byAuthor[author.String], site.String)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, false, err
	}
	if migrated && !ready {
		return nil, true, httpx.Named(http.StatusServiceUnavailable, "ReadStateProjectionUnavailable", "PDS read-state projection is unavailable")
	}
	return matchScopeSites(scopes, byAuthor), migrated, nil
}
