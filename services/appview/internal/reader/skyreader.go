package reader

import (
	"cmp"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/ingest"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/isotime"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/personalspace"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/publications"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
	"golang.org/x/sync/errgroup"
)

func isSkyreaderPrivate(row publications.Row) bool {
	return strings.HasPrefix(row.SubscriptionPublicationID, "at:space/") && row.AuthorDID == thinstore.RssAuthorDID && len(row.Scope.PublicationSiteURLs) > 0
}

func (s *service) skyreaderRows(ctx context.Context, viewer string, selector thinstore.FeedSelector) ([]publications.Row, bool, error) {
	list := selector.Kind == thinstore.FeedList && strings.HasPrefix(selector.ID, "skyreader:")
	if s.publications == nil || (!list && !personalspace.HasSubscriptionGrant(ctx, viewer)) {
		return nil, false, nil
	}
	if selector.Kind == thinstore.FeedFollowing || (selector.Kind == thinstore.FeedList && !list) {
		return nil, false, nil
	}
	if selector.Kind == thinstore.FeedKindPublication && !strings.HasPrefix(selector.ID, atproto.RSSPublicationPrefix) {
		// Private RSS rows cannot match this ID. Keep discovery on a cold or
		// stale projection, where loading the sidebar can restore membership.
		setFeedPhase(ctx, "projection_lookup")
		var fresh bool
		err := s.db.Reader().QueryRowContext(ctx, `SELECT EXISTS (
			SELECT 1 FROM appview_viewer_feeds
			WHERE viewer_did=? AND feed_kind='publication' AND feed_id=? AND updated_at>?
		)`, viewer, selector.ID, thinstore.CursorTimestamp(time.Now().Add(-publications.ProjectionMaxAge))).Scan(&fresh)
		if err != nil {
			return nil, true, err
		}
		if fresh {
			return nil, false, nil
		}
	}
	if !list {
		setFeedPhase(ctx, "space_records")
		records, err := personalspace.PrivateSubscriptionRecords(ctx, viewer)
		if err != nil {
			return nil, true, err
		}
		if len(records) == 0 {
			return nil, false, nil
		}
	}
	if list && selector.ID != "skyreader:"+viewer && !strings.HasPrefix(selector.ID, "skyreader:"+viewer+"/category/") {
		return nil, true, httpx.ErrNotFound
	}
	setFeedPhase(ctx, "sidebar")
	sidebar, err := s.publications.Cached(ctx, viewer)
	if err != nil {
		return nil, true, err
	}
	if sidebar == nil {
		sidebar, err = s.publications.Load(ctx, &reqctx.Auth{DID: viewer}, false)
		if err != nil {
			return nil, true, err
		}
	}
	if list {
		rows, ok := sidebar.SkyreaderRows(selector.ID)
		if !ok {
			return nil, true, httpx.ErrNotFound
		}
		return rows, true, nil
	}
	rows := sidebar.ScopeFor(string(selector.Kind), selector.ID, selector.ID)
	return rows, slices.ContainsFunc(rows, isSkyreaderPrivate), nil
}

type privateArticle struct {
	item       thinstore.EntryListItem
	body       *string
	historical bool
}

type privateRSSBatch struct {
	articles    []privateArticle
	unavailable int
	rateLimit   *ingest.PrivateRSSRateLimit
}

func (b privateRSSBatch) failure() error {
	if b.rateLimit != nil {
		return b.rateLimit
	}
	return httpx.Named(http.StatusServiceUnavailable, "PrivateFeedUnavailable", "Private RSS feeds could not be loaded. Please retry.")
}

func privateRows(rows []publications.Row) []publications.Row {
	return slices.DeleteFunc(slices.Clone(rows), func(row publications.Row) bool { return !isSkyreaderPrivate(row) })
}

func (s *service) fetchPrivateRSSBatch(ctx context.Context, private []publications.Row, detail bool) (privateRSSBatch, error) {
	group, workerCtx := errgroup.WithContext(ctx)
	group.SetLimit(privateFeedWindow)
	byFeed := make([][]privateArticle, len(private))
	failures := make([]error, len(private))
	fetch := s.readPrivateRSS
	if fetch == nil {
		fetch = ingest.ReadPrivateRSS
	}
	if s.privateFeeds != nil {
		source, viewer := fetch, reqctx.ViewerDID(ctx)
		fetch = func(ctx context.Context, feed string) ([]thinstore.IndexedContentItem, error) {
			return s.privateFeeds.read(ctx, viewer, feed, source)
		}
	}
	for i, row := range private {
		group.Go(func() error {
			if workerCtx.Err() != nil {
				return workerCtx.Err()
			}
			entries, err := fetch(workerCtx, row.Scope.PublicationSiteURLs[0])
			if err != nil {
				failures[i] = err
				return nil
			}
			historical := func(ref string) bool { return strings.Contains(ref, "/"+personalspace.SpaceType+"/self/") }
			hasHistory := historical(row.SubscriptionPublicationID) || slices.ContainsFunc(row.SubscriptionRecordURIs, historical)
			seen := map[string]bool{}
			for _, entry := range entries {
				item, _, ok := makeEntry(entry.URI, entry.Render.EncodedJSON(), entry.CreatedAt, false)
				if !ok || seen[item.EntryID] {
					continue
				}
				seen[item.EntryID] = true
				var body *string
				if detail {
					body = entry.Render.ContentHTML
					if body == nil {
						body = item.Summary
					}
				}
				byFeed[i] = append(byFeed[i], privateArticle{item: item.WithPublicationID(row.PublicationID), body: body, historical: hasHistory})
			}
			return nil
		})
	}
	if err := group.Wait(); err != nil {
		return privateRSSBatch{}, err
	}
	if err := ctx.Err(); err != nil {
		return privateRSSBatch{}, err
	}
	var batch privateRSSBatch
	for i, err := range failures {
		if err != nil {
			batch.unavailable++
			if batch.rateLimit == nil {
				errors.As(err, &batch.rateLimit)
			}
		}
		batch.articles = append(batch.articles, byFeed[i]...)
	}
	return batch, nil
}

func (s *service) privateArticles(ctx context.Context, rows []publications.Row, detail, requireAll bool) ([]privateArticle, error) {
	batch, err := s.fetchPrivateRSSBatch(ctx, privateRows(rows), detail)
	if err != nil {
		return nil, err
	}
	if batch.unavailable > 0 && (requireAll || batch.unavailable == len(rows)) {
		return nil, batch.failure()
	}
	return batch.articles, nil
}

// Count recovery is best effort so one unreachable publisher cannot hide other totals.
func (s *service) privateUnreadArticles(ctx context.Context, rows []publications.Row) ([]privateArticle, int, error) {
	private := privateRows(rows)
	batch, err := s.fetchPrivateRSSBatch(ctx, private, false)
	if batch.unavailable > 0 {
		slog.WarnContext(ctx, "Private RSS unread counts partially unavailable", "failed", batch.unavailable, "total", len(private))
	}
	return batch.articles, batch.unavailable, err
}

// Only opaque article keys leave the request to look up the viewer's read marks.
func privateReadStates(ctx context.Context, db rowsQueryer, viewer string, articles []privateArticle) error {
	if len(articles) == 0 {
		return nil
	}
	ids := make([]string, len(articles))
	for i, article := range articles {
		ids[i] = article.item.EntryID
	}
	raw, _ := json.Marshal(ids)
	query := `SELECT subject_uri,1 FROM read_marks WHERE viewer_did=?1 AND subject_uri IN (SELECT value FROM json_each(?2))
 UNION ALL SELECT subject_uri,0 FROM appview_unread_overrides WHERE viewer_did=?1 AND subject_uri IN (SELECT value FROM json_each(?2))
 UNION ALL SELECT subject_uri,is_read FROM appview_pds_read_state_exact WHERE viewer_did=?1 AND subject_uri IN (SELECT value FROM json_each(?2))`
	marks, err := db.QueryContext(ctx, query, viewer, string(raw))
	if err != nil {
		return err
	}
	exact := map[string]bool{}
	for marks.Next() {
		var id string
		var read bool
		if err := marks.Scan(&id, &read); err != nil {
			marks.Close()
			return err
		}
		exact[id] = read
	}
	if err := marks.Close(); err != nil {
		return err
	}
	if err := marks.Err(); err != nil {
		return err
	}
	missing := map[string]bool{}
	for _, article := range articles {
		if _, explicit := exact[article.item.EntryID]; article.historical && !explicit {
			missing[article.item.EntryID] = true
		}
	}
	if len(missing) > 0 {
		// The previous reader indexed these RSS keys with the feed URL embedded.
		// Stream only this owner's existing read marks and compare opaque IDs locally.
		// Explicit decisions made after switching to private IDs take precedence.
		legacy, err := db.QueryContext(ctx, `SELECT subject_uri FROM read_marks WHERE viewer_did=? AND subject_uri GLOB 'rssentry:*' AND subject_uri NOT GLOB 'rssentry:private:*'`, viewer)
		if err != nil {
			return err
		}
		defer legacy.Close()
		for legacy.Next() {
			var id string
			if err := legacy.Scan(&id); err != nil {
				return err
			}
			feed, key, ok := thinstore.DecodeRSSEntryID(id)
			if !ok {
				continue
			}
			canonical, ok := thinstore.NormalizeFeedURL(feed)
			if !ok {
				continue
			}
			opaque := ingest.PrivateRSSArticleID(canonical, key)
			if missing[opaque] {
				exact[opaque] = true
				delete(missing, opaque)
				if len(missing) == 0 {
					break
				}
			}
		}
		if err := legacy.Err(); err != nil {
			return err
		}
	}
	for i := range articles {
		articles[i].item.IsRead = exact[articles[i].item.EntryID]
	}
	return nil
}

// Large private lists are read in stable source windows. This bounds publisher
// requests per page while retaining a continuation through the whole membership.
const privateFeedWindow = 8

type skyreaderCursor struct {
	Fingerprint string `json:"f"`
	Offset      int    `json:"o"`
	After       string `json:"a,omitempty"`
}

const skyreaderCursorPrefix = "skyreader-page."

func cursorForSkyreader(c skyreaderCursor) *string {
	b, _ := json.Marshal(c)
	encoded := skyreaderCursorPrefix + base64.RawURLEncoding.EncodeToString(b)
	return &encoded
}
func decodeSkyreaderCursor(raw string) (skyreaderCursor, bool) {
	var c skyreaderCursor
	if len(raw) > 8192 || !strings.HasPrefix(raw, skyreaderCursorPrefix) {
		return c, false
	}
	b, e := base64.RawURLEncoding.DecodeString(strings.TrimPrefix(raw, skyreaderCursorPrefix))
	if e != nil || json.Unmarshal(b, &c) != nil || len(c.Fingerprint) != 64 || c.Offset < 0 || c.Offset%privateFeedWindow != 0 {
		return c, false
	}
	if c.After != "" {
		if _, _, ok := thinstore.DecodeCursor(c.After); !ok {
			return c, false
		}
	}
	return c, true
}
func skyreaderFeedError(w http.ResponseWriter, r *http.Request, err error) error {
	var rate *ingest.PrivateRSSRateLimit
	if errors.As(err, &rate) {
		w.Header().Set("Retry-After", strconv.Itoa(rate.Seconds))
		return feedError(w, r, 429, "RateLimitExceeded", "The feed publisher requested a delay. Please retry later.", true)
	}
	if httpx.StatusOf(err) == http.StatusServiceUnavailable {
		return feedError(w, r, 503, "PrivateFeedUnavailable", "Private RSS feeds could not be loaded. Please retry.", true)
	}
	return err
}

type skyreaderPageResult struct {
	thinstore.EntryListResponse
	partial bool
	more    bool
}

func (page skyreaderPageResult) writeFeed(w http.ResponseWriter) error {
	w.Header().Set("Cache-Control", "private, no-store")
	if page.partial {
		w.Header().Set("X-AppView-Private-RSS-Partial", "true")
	}
	if page.more {
		w.Header().Set("X-AppView-Private-RSS-More", "true")
	}
	return httpx.OK(w, page.EntryListResponse)
}

func (s *service) skyreaderPage(ctx context.Context, viewer string, rows []publications.Row, args pageArgs) (skyreaderPageResult, error) {
	public := slices.DeleteFunc(slices.Clone(rows), isSkyreaderPrivate)
	private := privateRows(rows)
	slices.SortFunc(private, func(a, b publications.Row) int { return cmp.Compare(a.PublicationID, b.PublicationID) })
	sourceIDs := []string{viewer, string(args.filter)}
	for _, row := range rows {
		sourceIDs = append(sourceIDs, row.PublicationID+"|"+row.SubscriptionPublicationID)
	}
	digest := sha256.Sum256([]byte(strings.Join(sourceIDs, "\x00")))
	position := skyreaderCursor{Fingerprint: hex.EncodeToString(digest[:])}
	if args.cursor != nil {
		parsed, ok := decodeSkyreaderCursor(*args.cursor)
		if !ok && len(rows) == 1 {
			if _, _, legacy := thinstore.DecodeCursor(*args.cursor); legacy {
				parsed = position
				parsed.After = *args.cursor
				ok = true
			}
		}
		if !ok || parsed.Fingerprint != position.Fingerprint || (parsed.Offset > 0 && parsed.Offset >= len(private)) {
			return skyreaderPageResult{}, httpx.ErrBadRequest
		}
		position = parsed
		args.cursor = nil
		if position.After != "" {
			args.cursor = &position.After
		}
	}
	end := min(position.Offset+privateFeedWindow, len(private))
	window := private[position.Offset:end]
	if position.Offset > 0 {
		public = nil
	}
	setFeedPhase(ctx, "private_rss")
	batch, err := s.fetchPrivateRSSBatch(ctx, window, false)
	if err != nil {
		return skyreaderPageResult{}, err
	}
	// Never let an unavailable window strand the next one. Keep one bounded
	// window per request and retain terminal errors for private-only feeds.
	more := end < len(private)
	if len(public) == 0 && !more && batch.unavailable > 0 && batch.unavailable == len(window) {
		return skyreaderPageResult{}, batch.failure()
	}
	articles := batch.articles
	var page thinstore.EntryListResponse
	setFeedPhase(ctx, "db")
	err = s.db.Read(ctx, func(tx *sql.Tx) error {
		var err error
		page, err = listEntries(ctx, tx, viewer, publicationScopes(viewer, public), args.filter, args.cursor, args.limit, true)
		if err != nil {
			return err
		}
		return privateReadStates(ctx, tx, viewer, articles)
	})
	if err != nil {
		return skyreaderPageResult{}, err
	}
	setFeedPhase(ctx, "merge_page")
	var lastTime time.Time
	var lastID string
	if args.cursor != nil {
		lastTime, lastID, _ = thinstore.DecodeCursor(*args.cursor)
	}
	for _, a := range articles {
		item := a.item
		if args.filter == thinstore.FilterRead && !item.IsRead || args.filter == thinstore.FilterUnread && item.IsRead {
			continue
		}
		if args.cursor != nil && (item.FeedPositionAt.After(lastTime) || (item.FeedPositionAt.Equal(lastTime) && item.EntryID >= lastID)) {
			continue
		}
		page.Entries = append(page.Entries, item)
	}
	slices.SortFunc(page.Entries, func(a, b thinstore.EntryListItem) int {
		if x := b.FeedPositionAt.Compare(a.FeedPositionAt); x != 0 {
			return x
		}
		return cmp.Compare(b.EntryID, a.EntryID)
	})
	if len(page.Entries) > args.limit || (page.Cursor != nil && len(page.Entries) > 0) {
		page.Entries = page.Entries[:min(args.limit, len(page.Entries))]
		end := page.Entries[len(page.Entries)-1]
		next := thinstore.EncodeCursor(end.FeedPositionAt, end.EntryID)
		page.Cursor = &next
	}
	if page.Cursor != nil {
		position.After = *page.Cursor
		page.Cursor = cursorForSkyreader(position)
	} else if more {
		position.Offset = end
		position.After = ""
		page.Cursor = cursorForSkyreader(position)
	}
	return skyreaderPageResult{EntryListResponse: page, partial: batch.unavailable > 0, more: more}, nil
}

func (s *service) skyreaderDetail(w http.ResponseWriter, r *http.Request, id string) error {
	ctx := r.Context()
	viewer := reqctx.ViewerDID(ctx)
	if !personalspace.HasSubscriptionGrant(ctx, viewer) {
		return httpx.ErrNotFound
	}
	rows, _, err := s.skyreaderRows(ctx, viewer, thinstore.NewFeedSelector(thinstore.FeedList, "skyreader:"+viewer))
	if err != nil {
		return err
	}
	rows = slices.DeleteFunc(rows, func(r publications.Row) bool {
		return !isSkyreaderPrivate(r) || !strings.HasPrefix(id, ingest.PrivateRSSPrefix(r.Scope.PublicationSiteURLs[0]))
	})
	if len(rows) == 0 {
		return httpx.ErrNotFound
	}
	articles, err := s.privateArticles(ctx, rows, true, true)
	if err != nil {
		return skyreaderFeedError(w, r, err)
	}
	for _, a := range articles {
		if a.item.EntryID != id {
			continue
		}
		result := []privateArticle{a}
		if err := privateReadStates(ctx, s.db.Reader(), viewer, result); err != nil {
			return err
		}
		item := result[0].item
		return httpx.OK(w, entryResponse{item.EntryID, item.Title, item.Summary, isotime.Time{Time: item.PublishedAt}, item.ThumbnailURL, item.IsRead, a.body, item.OriginalURL, item.ContentLabels})
	}
	return httpx.ErrNotFound
}

func includePrivateUnread(articles []privateArticle, visit func(string, time.Time) error) error {
	for _, a := range articles {
		if !a.item.IsRead {
			if err := visit(a.item.EntryID, a.item.PublishedAt); err != nil {
				return err
			}
		}
	}
	return nil
}
