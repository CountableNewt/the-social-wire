package reader

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"strings"
	"time"
	_ "time/tzdata"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/publications"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

type readAgeOption struct {
	Days   int    `json:"days"`
	Before string `json:"before"`
	Count  int    `json:"count"`
}

type readAgeResponse struct {
	Options      []readAgeOption `json:"options"`
	ReferenceDay string          `json:"referenceDay"`
}

func validateBulkScope(scope bulkScope) error {
	if scope.Kind == "publication" {
		if strings.TrimSpace(scope.PublicationID) == "" {
			return httpx.Errorf(http.StatusBadRequest, "publication scope requires publicationId")
		}
	} else if scope.Kind == "folder" {
		if strings.TrimSpace(scope.FolderRKey) == "" {
			return httpx.Errorf(http.StatusBadRequest, "folder scope requires folderRkey")
		}
	} else if scope.Kind != "subscribed" && scope.Kind != "following" {
		return httpx.Errorf(http.StatusBadRequest, "Unsupported read scope")
	}
	return nil
}

func (s *service) bulkSources(ctx context.Context, auth *reqctx.Auth, scope bulkScope) ([]thinstore.PublicationScope, []privateArticle, error) {
	return s.selectionSources(ctx, auth, scope, nil, false)
}

func (s *service) selectionSources(ctx context.Context, auth *reqctx.Auth, scope bulkScope, ids []string, unread bool) ([]thinstore.PublicationScope, []privateArticle, error) {
	setFeedPhase(ctx, "sidebar")
	sidebar, err := s.publications.Cached(ctx, auth.DID)
	if err != nil {
		return nil, nil, err
	}
	if sidebar == nil {
		sidebar, err = s.publications.Load(ctx, auth, false)
		if err != nil {
			return nil, nil, err
		}
	}
	rows := sidebar.ScopeFor(scope.Kind, scope.PublicationID, scope.FolderRKey)
	if scope.Kind == "publications" {
		// Match ScopeFor("publication") once per ID in a single sidebar pass.
		wanted := make(map[string]bool, len(ids))
		for _, id := range ids {
			wanted[id] = true
		}
		for _, row := range sidebar.AllRows {
			if wanted[row.PublicationID] {
				rows = append(rows, row)
				delete(wanted, row.PublicationID)
			}
		}
		if len(wanted) != 0 {
			return nil, nil, httpx.Errorf(http.StatusBadRequest, "Unknown publication in read scope")
		}
	}
	public, private := splitBulkRows(rows)
	// Selection responses already limit exact read marks to 100,000 subjects.
	scopes := publicationScopes(auth.DID, public)
	if len(private) > 500 || (unread && len(scopes)+len(private) > maxPreparedPublications) {
		return nil, nil, httpx.Errorf(http.StatusRequestEntityTooLarge, "Select a smaller read scope")
	}
	setFeedPhase(ctx, "private_rss")
	articles, err := s.privateArticles(ctx, private, false, unread || len(public) == 0)
	if err != nil {
		return nil, nil, err
	}
	return scopes, articles, nil
}

// Sidebar membership can repeat a publication across sections. Work on each
// private feed once, preserving the sidebar's merged subscription metadata.
func splitBulkRows(rows []publications.Row) (public, private []publications.Row) {
	seen := make(map[string]bool)
	for _, row := range rows {
		if !isSkyreaderPrivate(row) {
			public = append(public, row)
			continue
		}
		if !seen[row.PublicationID] {
			private = append(private, row)
			seen[row.PublicationID] = true
		}
	}
	return public, private
}

func (s *service) readAgeOptions(w http.ResponseWriter, r *http.Request) error {
	scope := bulkScope{httpx.Query(r, "kind"), httpx.Query(r, "publicationId"), httpx.Query(r, "folderRkey")}
	if err := validateBulkScope(scope); err != nil {
		return err
	}
	zoneName := httpx.Query(r, "timeZone")
	if zoneName == "" {
		return httpx.Errorf(http.StatusBadRequest, "timeZone is required")
	}
	zone, err := time.LoadLocation(zoneName)
	if err != nil || zoneName == "Local" {
		return httpx.Errorf(http.StatusBadRequest, "timeZone must be an IANA time zone identifier")
	}
	ctx := r.Context()
	auth := reqctx.AuthFrom(ctx)
	requested, private, err := s.bulkSources(ctx, auth, scope)
	if err != nil {
		return err
	}
	now := time.Now().In(zone)
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, zone)
	stream := strings.Contains(r.Header.Get("Accept"), "application/x-ndjson")
	emit := func(map[string]any) error { return nil }
	if stream {
		w.Header().Set("Content-Type", "application/x-ndjson")
		if w.Header().Get("Cache-Control") == "" {
			w.Header().Set("Cache-Control", "no-cache")
		}
		encoder := json.NewEncoder(w)
		emit = func(event map[string]any) error {
			if err := encoder.Encode(event); err != nil {
				return err
			}
			return http.NewResponseController(w).Flush()
		}
	}
	var offsets [8]int
	err = s.db.Read(ctx, func(tx *sql.Tx) error {
		offsets, err = unreadAgeHistogram(ctx, tx, auth.DID, requested, today)
		if err != nil {
			return err
		}
		if err := privateReadStates(ctx, tx, auth.DID, private); err != nil {
			return err
		}
		return includePrivateUnread(private, func(_ string, published time.Time) error {
			for days := 7; days >= 1; days-- {
				if published.Before(today.AddDate(0, 0, -(days - 1))) {
					offsets[days]++
					break
				}
			}
			return nil
		})
	})
	if err != nil {
		if stream {
			return emit(map[string]any{"type": "error", "message": "Couldn't load read-age options."})
		}
		return err
	}
	options := ageOptions(today, offsets)
	if stream {
		if err := emit(map[string]any{"type": "options", "options": options.Options, "referenceDay": options.ReferenceDay}); err != nil {
			return err
		}
		return emit(map[string]any{"type": "done"})
	}
	return httpx.OK(w, options)
}

func ageOptions(today time.Time, offsets [8]int) readAgeResponse {
	result := readAgeResponse{Options: []readAgeOption{}, ReferenceDay: readAgeTimestamp(today)}
	count := 0
	for days := 7; days >= 1; days-- {
		if offsets[days] == 0 {
			continue
		}
		count += offsets[days]
		result.Options = append(result.Options, readAgeOption{days, readAgeTimestamp(today.AddDate(0, 0, -(days - 1))), count})
	}
	for i, j := 0, len(result.Options)-1; i < j; i, j = i+1, j-1 {
		result.Options[i], result.Options[j] = result.Options[j], result.Options[i]
	}
	return result
}

func readAgeTimestamp(t time.Time) string {
	return t.UTC().Format("2006-01-02T15:04:05.000Z")
}

func (s *service) markReadBefore(w http.ResponseWriter, r *http.Request) error {
	var body struct {
		Scope  bulkScope `json:"scope"`
		Before string    `json:"before"`
	}
	if err := httpx.DecodeJSON(r, &body, 0); err != nil {
		return err
	}
	if err := validateBulkScope(body.Scope); err != nil {
		return err
	}
	now := time.Now()
	cutoff, err := time.Parse(time.RFC3339Nano, body.Before)
	if err != nil || cutoff.After(now) {
		return httpx.Errorf(http.StatusBadRequest, "before must be an ISO 8601 timestamp at or before now")
	}
	ctx := r.Context()
	auth := reqctx.AuthFrom(ctx)
	requested, private, err := s.bulkSources(ctx, auth, body.Scope)
	if err != nil {
		return err
	}
	entryIDs := []string{}
	unread := map[string]int{}
	err = s.db.Write(ctx, func(tx *sql.Tx) error {
		if err := requireLegacyWrite(ctx, tx, auth.DID); err != nil {
			return err
		}
		if err := privateReadStates(ctx, tx, auth.DID, private); err != nil {
			return err
		}
		collect := func(uri string, publishedAt time.Time) error {
			if publishedAt.Before(cutoff) {
				entryIDs = append(entryIDs, uri)
			}
			return nil
		}
		if err := includePrivateUnread(private, collect); err != nil {
			return err
		}
		if err := forEachUnread(ctx, tx, auth.DID, requested, collect); err != nil {
			return err
		}
		if len(entryIDs) == 0 {
			var err error
			unread, err = counts(ctx, tx, auth.DID, requested)
			return err
		}
		jsonIDs, err := json.Marshal(entryIDs)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM appview_unread_overrides WHERE viewer_did=? AND
			subject_uri IN (SELECT value FROM json_each(?))`, auth.DID, string(jsonIDs)); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO read_marks(viewer_did,subject_uri,created_at)
			SELECT ?,value,? FROM json_each(?)`, auth.DID, thinstore.CursorTimestamp(now), string(jsonIDs)); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "UPDATE appview_unread_counters SET dirty=1 WHERE viewer_did=?", auth.DID); err != nil {
			return err
		}
		if err := invalidateCaches(ctx, tx, auth.DID); err != nil {
			return err
		}
		unread, err = counts(ctx, tx, auth.DID, requested)
		return err
	})
	if err != nil {
		return err
	}
	return httpx.OK(w, map[string]any{"marked": len(entryIDs), "entryIds": entryIDs, "readAt": readAgeTimestamp(now), "unreadCounts": unread})
}

// Unlike presentation feeds, read mutations retain duplicate article records so
// they cannot reappear unread after another copy was acted on.
func forEachUnread(ctx context.Context, db rowsQueryer, viewer string, requested []thinstore.PublicationScope, visit func(string, time.Time) error) error {
	if len(requested) == 0 {
		return nil
	}
	query, args, err := unreadCandidates(ctx, db, viewer, requested)
	if err != nil {
		return err
	}
	rows, err := db.QueryContext(ctx, query+" ORDER BY "+thinstore.FeedTimestampSQL("created_at")+" DESC, uri DESC", args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var uri, created string
		var published sql.NullString
		if err := rows.Scan(&uri, &created, &published); err != nil {
			return err
		}
		date, err := time.Parse(time.RFC3339Nano, published.String)
		if err != nil {
			date, err = time.Parse(time.RFC3339Nano, created)
			if err != nil {
				continue
			}
		}
		if err := visit(uri, date); err != nil {
			return err
		}
	}
	return rows.Err()
}

// unreadCandidates returns the distinct unread (uri, created_at, published_at)
// rows for the requested scopes as a subquery with its arguments.
func unreadCandidates(ctx context.Context, db rowsQueryer, viewer string, requested []thinstore.PublicationScope) (string, []any, error) {
	return bulkCandidateQuery(ctx, db, viewer, requested, true, time.Time{})
}

// A mixed Mark All selection needs exact IDs, but never a publication date.
// Keep the same scope and read predicates and sort before returning just URIs.
func forEachUnreadURI(ctx context.Context, db rowsQueryer, viewer string, requested []thinstore.PublicationScope, visit func(string) error) error {
	return forEachBulkURI(ctx, db, viewer, requested, time.Time{}, visit)
}

// Marking unread must cover pending client reads too. A nonzero allThrough
// selects every live scoped entry through the action time regardless of marks.
func forEachBulkURI(ctx context.Context, db rowsQueryer, viewer string, requested []thinstore.PublicationScope, allThrough time.Time, visit func(string) error) error {
	if len(requested) == 0 {
		return nil
	}
	query, args, err := bulkCandidateQuery(ctx, db, viewer, requested, false, allThrough)
	if err != nil {
		return err
	}
	rows, err := db.QueryContext(ctx, query+" ORDER BY "+thinstore.FeedTimestampSQL("created_at")+" DESC, uri DESC", args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var uri string
		if err := rows.Scan(&uri); err != nil {
			return err
		}
		if err := visit(uri); err != nil {
			return err
		}
	}
	return rows.Err()
}

func bulkCandidateQuery(ctx context.Context, db rowsQueryer, viewer string, requested []thinstore.PublicationScope, includePublished bool, allThrough time.Time) (string, []any, error) {
	matched, migrated, err := readerScopeSnapshot(ctx, db, viewer, requested)
	if err != nil {
		return "", nil, err
	}
	var singleSite, general []feedMatch
	for _, scope := range matched {
		if len(scope.Sites) == 1 {
			singleSite = append(singleSite, scope)
		} else {
			general = append(general, scope)
		}
	}
	columns := "uri"
	selectColumns := "ci.uri,ci.created_at"
	if includePublished {
		columns += ",created_at,published_at"
		selectColumns += `,CASE WHEN json_valid(ci.render_json) THEN json_extract(ci.render_json,'$.publishedAt') END AS published_at`
	}
	var branches []string
	var args []any
	now := thinstore.CursorTimestamp(time.Now())
	appendBranch := func(scopes []feedMatch, index, predicate string) error {
		if len(scopes) == 0 {
			return nil
		}
		scopeJSON, err := json.Marshal(scopes)
		if err != nil {
			return err
		}
		if !allThrough.IsZero() {
			branches = append(branches, `SELECT `+selectColumns+`,0 AS is_read FROM `+readerScopeRows+`
				CROSS JOIN content_items ci `+index+` ON ci.author_did=scopes.author AND `+predicate+`
				WHERE ci.expires_at>? AND ci.created_at_us<=?`)
			args = append(args, string(scopeJSON), now, sqlitedb.TimeMicroseconds(allThrough))
			return nil
		}
		// Resolve the publication floor once before walking its content. A
		// single-site scope seeks the author/site index instead of filtering
		// every feed belonging to a shared RSS author through json_each.
		if migrated {
			branches = append(branches, `SELECT `+selectColumns+`,0 AS is_read FROM `+readerScopeRows+`
				CROSS JOIN content_items ci `+index+` ON ci.author_did=scopes.author AND `+predicate+`
				LEFT JOIN read_marks rm ON rm.viewer_did=? AND rm.subject_uri=ci.uri
				WHERE ci.expires_at>? AND rm.subject_uri IS NULL`)
			args = append(args, string(scopeJSON), viewer, now)
			return nil
		}
		branches = append(branches, `SELECT `+selectColumns+`, `+
			readExpression+` AS is_read FROM `+readerScopeRows+`
			LEFT JOIN appview_publication_read_floors floor ON floor.viewer_did=? AND floor.publication_id=scopes.pub
			CROSS JOIN content_items ci `+index+` ON ci.author_did=scopes.author AND `+predicate+`
			LEFT JOIN read_marks rm ON rm.viewer_did=? AND rm.subject_uri=ci.uri
			LEFT JOIN appview_unread_overrides uo ON uo.viewer_did=? AND uo.subject_uri=ci.uri
			WHERE ci.expires_at>?`)
		args = append(args, migrated, string(scopeJSON), viewer, viewer, viewer, now)
		return nil
	}
	if err := appendBranch(singleSite, "INDEXED BY idx_content_items_author_site_timestamp_uri", "ci.publication_site=json_extract(scopes.sites,'$[0]')"); err != nil {
		return "", nil, err
	}
	if err := appendBranch(general, "", "(scopes.sites IS NULL OR ci.publication_site IN (SELECT value FROM json_each(scopes.sites)))"); err != nil {
		return "", nil, err
	}
	if len(branches) == 0 {
		if !includePublished {
			return "SELECT DISTINCT uri FROM content_items WHERE 0", nil, nil
		}
		return "SELECT uri,created_at,NULL AS published_at FROM content_items WHERE 0", nil, nil
	}
	return "SELECT DISTINCT " + columns + " FROM (" + strings.Join(branches, " UNION ALL ") + ") candidates WHERE is_read=0", args, nil
}

// unreadAgeHistogram buckets unread entries by local-day age in the database,
// so only one aggregate row crosses the (remote) connection. offsets[d] counts
// entries older than day d's cutoff but not older than day d+1's.
func unreadAgeHistogram(ctx context.Context, db rowsQueryer, viewer string, requested []thinstore.PublicationScope, today time.Time) ([8]int, error) {
	var offsets [8]int
	if len(requested) == 0 {
		return offsets, nil
	}
	query, args, err := unreadCandidates(ctx, db, viewer, requested)
	if err != nil {
		return offsets, err
	}
	// Normalize to UTC with nine fractional digits so cutoffs compare as strings;
	// an unparseable publishedAt falls back to created_at like forEachUnread.
	date := "COALESCE(" + thinstore.FeedTimestampSQL("published_at") + "," + thinstore.FeedTimestampSQL("created_at") + ")"
	sums := make([]string, 0, 7)
	cutoffs := make([]any, 0, 7)
	for days := 7; days >= 1; days-- {
		sums = append(sums, "COALESCE(SUM(t < ?),0)")
		cutoffs = append(cutoffs, today.AddDate(0, 0, -(days-1)).UTC().Format("2006-01-02T15:04:05.000000000Z"))
	}
	var older [8]int
	dest := make([]any, 0, 7)
	for days := 7; days >= 1; days-- {
		dest = append(dest, &older[days])
	}
	err = db.QueryRowContext(ctx, "SELECT "+strings.Join(sums, ",")+" FROM (SELECT "+date+" AS t FROM ("+query+"))",
		append(cutoffs, args...)...).Scan(dest...)
	if err != nil {
		return offsets, err
	}
	for days := 7; days >= 1; days-- {
		offsets[days] = older[days]
		if days < 7 {
			offsets[days] -= older[days+1]
		}
	}
	return offsets, nil
}
