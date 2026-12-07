package reader

import (
	"strings"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

// A completed sidebar refresh records both feed selectors even when they are
// empty. Before the first refresh, missing membership is not evidence of removal.
const retainedLegacyFloors = `WITH sidebar_ready AS (
 SELECT count(DISTINCT feed_kind)=2 AS ready FROM appview_viewer_feeds
 WHERE viewer_did=?1 AND feed_id='' AND feed_kind IN ('subscribed','following')
), current_publications AS (
 SELECT publication_id FROM appview_feed_publications
 WHERE viewer_did=?1 AND feed_id='' AND feed_kind IN ('subscribed','following')
), retained_floors AS (
 SELECT * FROM appview_publication_read_floors WHERE viewer_did=?1
 AND (NOT (SELECT ready FROM sidebar_ready) OR publication_id IN (SELECT publication_id FROM current_publications))
)`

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
