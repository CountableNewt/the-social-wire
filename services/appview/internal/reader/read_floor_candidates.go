package reader

import "github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"

// Seek one feed directly when an RSS author owns many publications. Keeping
// the site predicate outside an OR lets SQLite use the existing ordered index.
func newestScopeFloorsQuery() string {
	branch := func(index, predicate string) string {
		return `SELECT c.uri FROM content_items c INDEXED BY ` + index + `
			WHERE c.author_did=s.author AND ` + predicate + ` AND c.expires_at>?
			ORDER BY ` + thinstore.FeedTimestampSQL("c.created_at") + ` DESC,c.uri DESC LIMIT 1`
	}
	singleSite := branch("idx_content_items_author_site_timestamp_uri", "c.publication_site=json_extract(s.sites,'$[0]')")
	otherSites := branch("idx_content_items_author_timestamp_uri", "(s.sites IS NULL OR c.publication_site IN (SELECT value FROM json_each(s.sites)))")
	return `WITH s AS (SELECT json_extract(value,'$.pub') AS pub,
		json_extract(value,'$.author') AS author,json_extract(value,'$.sites') AS sites FROM json_each(?))
		SELECT s.pub,ci.uri,ci.created_at FROM s JOIN content_items ci ON ci.uri=
		CASE WHEN json_array_length(s.sites)=1 THEN (` + singleSite + `) ELSE (` + otherSites + `) END`
}
