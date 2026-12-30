package reader

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/isotime"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/personalspace"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/publications"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

type EnrollFunc func(context.Context, *reqctx.Auth, thinstore.EnrollRequest) (int, error)

type service struct {
	readPrivateRSS    func(context.Context, string) ([]thinstore.IndexedContentItem, error)
	privateFeeds      *privateFeedCache
	spaceReader       spaceReaderFactory
	db                *sqlitedb.DB
	publications      *publications.Service
	lists             *standardLists
	enroll            EnrollFunc
	bootstrapHooks    []func([]thinstore.PublicationScope)
	verifyEntry       func(context.Context, string) (bool, error)
	prepareRefresh    func(context.Context, *reqctx.Auth) (context.Context, error)
	refreshScope      func(context.Context, *reqctx.Auth, thinstore.PublicationScope) (int, error)
	generationFetcher *readstate.LiveRecordFetcher
	confirmationSlots chan struct{}
	verifiedChunks    *readstate.VerifiedRecordCache
	recoveryClaim     *recoveryClaim
	durableRecovery   bool
	reconciles        reconcileState
	recoverySlots     chan struct{}
}

type Options struct {
	// DurableRecovery queues public PDS recovery instead of detaching request work.
	DurableRecovery bool
	Bootstrap       func([]thinstore.PublicationScope)
	VerifyEntry     func(context.Context, string) (bool, error)
	PrepareRefresh  func(context.Context, *reqctx.Auth) (context.Context, error)
	RefreshScope    func(context.Context, *reqctx.Auth, thinstore.PublicationScope) (int, error)
}

// Register serves reader routes and returns the read-state readiness gate for
// other routes that serve the viewer's projection, such as the sidebar.
func Register(group *httpx.Group, db *sqlitedb.DB, publications *publications.Service, enroll EnrollFunc, options Options) httpx.Middleware {
	s := &service{db: db, publications: publications, privateFeeds: newPrivateFeedCache(), enroll: enroll, verifyEntry: options.VerifyEntry, refreshScope: options.RefreshScope, prepareRefresh: options.PrepareRefresh,
		durableRecovery: options.DurableRecovery, confirmationSlots: make(chan struct{}, 4), recoverySlots: make(chan struct{}, 2), verifiedChunks: readstate.NewDefaultVerifiedRecordCache()}
	group.Get("/v1/auth/session", authenticated(authenticatedSession))
	// Feed timeouts can also occur during configuration and subscription lookup,
	// before the materialized feed query starts.
	feed := traceFeed(s.requireReadState(authenticated(s.feed)))
	group.Get("/v1/appview/feed", feed)
	group.Get("/xrpc/app.thesocialwire.appview.getFeed", feed)
	// Trace outside the readiness gate so its authorization time is included.
	group.Post("/xrpc/app.thesocialwire.appview.prepareReadState", traceReadState("prepare", s.requireReadState(authenticated(s.prepareReadState))))
	group.Post("/xrpc/app.thesocialwire.appview.confirmSpaceReadState", traceReadState("confirm-space", s.requireReadState(authenticated(s.confirmSpaceReadState))))
	group = group.Use(s.requireReadState)
	if options.Bootstrap != nil {
		s.bootstrapHooks = []func([]thinstore.PublicationScope){options.Bootstrap}
	}
	if publications != nil && publications.Repository() != nil {
		s.lists = newStandardLists(publications)
		registerLists(group, s.lists)
		repo := publications.Repository()
		s.generationFetcher = readstate.NewLiveRecordFetcher(readstate.NewHTTPRecordGetter(repo.HTTPClient(), strictPDSResolver{repo.Resolver()}))
		s.spaceReader = func(ctx context.Context, viewer, token string) (readstate.SpaceJournalRepository, error) {
			return personalspace.NewReader(ctx, repo.Resolver(), viewer, token)
		}
	}
	for _, route := range []struct {
		method, path, xrpc string
		handler            httpx.Handler
	}{
		{"GET", "/v1/appview/entries", "listEntries", s.entries},
		{"GET", "/v1/appview/entry", "getEntry", s.entry},
		{"GET", "/v1/appview/unread-counts", "getUnreadCounts", s.unreadCounts},
		{"POST", "/v1/appview/mark-all-read", "markAllRead", s.markAllRead},
		{"POST", "/v1/appview/enroll", "enrollSources", s.enrollSources},
		{"POST", "/v1/appview/read-marks", "putReadMark", s.putReadMark},
		{"DELETE", "/v1/appview/read-marks", "deleteReadMark", s.deleteReadMark},
		{"DELETE", "/v1/appview/privacy/purge", "purgeViewerData", s.purge},
	} {
		group.Handle(route.method, route.path, authenticated(route.handler))
		method := route.method
		if method == http.MethodDelete {
			method = http.MethodPost
		}
		group.Handle(method, "/xrpc/app.thesocialwire.appview."+route.xrpc, authenticated(route.handler))
	}
	group.Get("/v1/appview/bootstrap-stream", authenticated(s.bootstrap))
	group.Post("/xrpc/app.thesocialwire.appview.refreshFeed", authenticated(s.refreshFeed))
	group.Get("/xrpc/app.thesocialwire.appview.getReadAgeOptions", authenticated(s.readAgeOptions))
	group.Post("/xrpc/app.thesocialwire.appview.markReadBefore", authenticated(s.markReadBefore))
	group.Get("/xrpc/app.thesocialwire.appview.getReadStateStatus", authenticated(s.readStateStatus))
	group.Post("/xrpc/app.thesocialwire.appview.exportReadState", authenticated(s.exportReadState))
	group.Post("/xrpc/app.thesocialwire.appview.confirmReadState", authenticated(s.confirmReadState))
	group.Post("/xrpc/app.thesocialwire.appview.beginSpaceReadState", authenticated(s.beginSpaceReadState))
	return s.requireReadState
}

func authenticated(next httpx.Handler) httpx.Handler {
	return func(w http.ResponseWriter, r *http.Request) error {
		if reqctx.AuthFrom(r.Context()) == nil {
			switch r.URL.Path {
			case "/v1/appview/feed", "/v1/appview/entries", "/xrpc/app.thesocialwire.appview.getFeed", "/xrpc/app.thesocialwire.appview.listEntries":
				return feedError(w, r, http.StatusUnauthorized, "unauthorized", "Authentication is required.", false)
			}
			return httpx.ErrUnauthorized
		}
		return next(w, r)
	}
}

func feedError(w http.ResponseWriter, r *http.Request, status int, code, message string, retryable bool) error {
	id := reqctx.RequestID(r.Context())
	if id != "" {
		w.Header().Set("X-Request-ID", id)
	}
	return httpx.JSON(w, status, map[string]any{"error": code, "message": message, "requestId": id, "retryable": retryable})
}

func invalidFeed(w http.ResponseWriter, r *http.Request, message string) error {
	return feedError(w, r, http.StatusBadRequest, "invalid_request", message, false)
}

type pageArgs struct {
	filter     thinstore.EntryListFilter
	cursor     *string
	limit      int
	maxEntries int
}

func parsePage(query url.Values, aggregate bool) (pageArgs, string) {
	args := pageArgs{filter: thinstore.FilterAll, limit: 50}
	if query.Has("filter") {
		args.filter = thinstore.EntryListFilter(query.Get("filter"))
	}
	switch args.filter {
	case thinstore.FilterAll, thinstore.FilterUnread, thinstore.FilterRead:
	default:
		return args, "Invalid `filter`"
	}
	if query.Has("cursor") {
		value := query.Get("cursor")
		if _, _, ok := thinstore.DecodeCursor(value); !ok {
			if _, sky := decodeSkyreaderCursor(value); !sky {
				return args, "Invalid `cursor`"
			}
		}
		args.cursor = &value
	}
	if query.Has("limit") {
		value, err := strconv.Atoi(query.Get("limit"))
		if err != nil || value < 1 || value > 100 {
			return args, "Invalid `limit`"
		}
		args.limit = value
	}
	if aggregate && query.Has("maxEntries") {
		value, err := strconv.Atoi(query.Get("maxEntries"))
		if err != nil || value < 1 || value > 500 {
			return args, "Invalid `maxEntries`"
		}
		args.maxEntries = value
		args.cursor = nil
	}
	return args, ""
}

func (s *service) feed(w http.ResponseWriter, r *http.Request) error {
	kind, ok := thinstore.ParseFeedKind(httpx.Query(r, "kind"))
	if !ok {
		return invalidFeed(w, r, "Query requires a valid `kind`")
	}
	selector := thinstore.NewFeedSelector(kind, httpx.Query(r, "id"))
	if kind.RequiresID() && selector.ID == "" {
		return invalidFeed(w, r, "Query requires `id` for this feed kind")
	}
	if kind == thinstore.FeedList && !strings.HasPrefix(selector.ID, "skyreader:") && s.lists != nil {
		setFeedPhase(r.Context(), "standard_list")
		return s.listFeed(w, r, selector.ID)
	}
	args, validation := parsePage(r.URL.Query(), false)
	if validation != "" {
		return invalidFeed(w, r, validation)
	}
	setFeedPhase(r.Context(), "subscriptions")
	if rows, handled, err := s.skyreaderRows(r.Context(), reqctx.ViewerDID(r.Context()), selector); handled {
		if err != nil {
			return err
		}
		setFeedPhase(r.Context(), "private_page")
		page, err := s.skyreaderPage(r.Context(), reqctx.ViewerDID(r.Context()), rows, args)
		if err != nil {
			return skyreaderFeedError(w, r, err)
		}
		return page.writeFeed(w)
	}
	setFeedPhase(r.Context(), "db")
	ctx, cancel := readerQueryContext(r.Context(), s.db.IsRemote())
	defer cancel()
	viewer := reqctx.ViewerDID(ctx)
	var page thinstore.EntryListResponse
	var updated string
	var projections bool
	err := s.db.Read(ctx, func(tx *sql.Tx) error {
		var matched []feedMatch
		var migrated bool
		var err error
		updated, _, matched, migrated, err = feedSnapshotWithMatches(ctx, tx, viewer, string(selector.Kind), selector.ID)
		// Discovery can replace a cached author-only row with a publication URI.
		// Resolve only a unique current membership, never an author-wide feed.
		if errors.Is(err, sql.ErrNoRows) && kind == thinstore.FeedKindPublication && strings.HasPrefix(selector.ID, "did:") {
			var publicationID string
			err = tx.QueryRowContext(ctx, `SELECT MIN(fp.feed_id)
				FROM appview_feed_publications fp
				JOIN appview_publication_scopes ps ON ps.viewer_did=fp.viewer_did AND ps.publication_id=fp.publication_id
				WHERE fp.viewer_did=? AND fp.feed_kind='publication' AND fp.feed_id=ps.publication_at_uri
				AND ps.author_did=? HAVING COUNT(*)=1`, viewer, selector.ID).Scan(&publicationID)
			if err == nil {
				updated, _, matched, migrated, err = feedSnapshotWithMatches(ctx, tx, viewer, string(kind), publicationID)
			}
		}
		if errors.Is(err, sql.ErrNoRows) {
			if err := tx.QueryRowContext(ctx, "SELECT EXISTS (SELECT 1 FROM appview_viewer_feeds WHERE viewer_did=?)", viewer).Scan(&projections); err != nil {
				return err
			}
			return sql.ErrNoRows
		}
		if err != nil {
			return err
		}
		page, err = listMatchedEntries(ctx, tx, viewer, matched, args.filter, args.cursor, args.limit, true, migrated)
		return err
	})
	setFeedPhase(r.Context(), "response")
	if errors.Is(err, sql.ErrNoRows) {
		if projections && kind != thinstore.FeedList {
			return feedError(w, r, http.StatusNotFound, "feed_unavailable", "Feed is not available to this viewer.", false)
		}
		return feedError(w, r, http.StatusServiceUnavailable, "feed_projection_warming", "The viewer feed projection is warming.", true)
	}
	if err != nil {
		return feedFailure(w, r, err)
	}
	if value, err := time.Parse(time.RFC3339Nano, updated); err == nil {
		updated = value.Format(time.RFC3339)
	}
	w.Header().Set("X-AppView-Feed-Source", "materialized_projection")
	w.Header().Set("X-AppView-Membership-Updated-At", updated)
	return httpx.OK(w, page)
}

func feedDeadlineResponse(w http.ResponseWriter, r *http.Request) error {
	return feedError(w, r, http.StatusGatewayTimeout, "feed_deadline_exceeded", "The feed request exceeded its deadline.", true)
}

func feedFailure(w http.ResponseWriter, r *http.Request, err error) error {
	logDatabaseFailure(r.Context(), "feed", err)
	if errors.Is(err, context.DeadlineExceeded) {
		return feedDeadlineResponse(w, r)
	}
	var typed *httpx.Error
	if errors.As(err, &typed) {
		return typed
	}
	return err
}

func requestScope(r *http.Request, viewer string) thinstore.PublicationScope {
	author := httpx.Query(r, "authorDid")
	if author == "" {
		author = viewer
	}
	var publication *string
	id := author
	if value := httpx.Query(r, "publicationAtUri"); value != "" {
		id, publication = value, &value
	}
	return thinstore.NewPublicationScope(viewer, id, author, publication, httpx.QueryAll(r, "publicationScopeAtUris", true),
		httpx.QueryAll(r, "publicationSiteUrls", true), nil, time.Time{})
}

func (s *service) entries(w http.ResponseWriter, r *http.Request) error {
	if !r.URL.Query().Has("authorDid") {
		return invalidFeed(w, r, "Query requires `authorDid`")
	}
	args, validation := parsePage(r.URL.Query(), true)
	if validation != "" {
		return invalidFeed(w, r, validation)
	}
	ctx, cancel := readerQueryContext(r.Context(), s.db.IsRemote())
	defer cancel()
	viewer := reqctx.ViewerDID(ctx)
	limit := args.limit
	if args.maxEntries > 0 {
		limit = args.maxEntries
	}
	if personalspace.HasSubscriptionGrant(ctx, viewer) {
		requested := requestScope(r, viewer)
		if requested.AuthorDID == thinstore.RssAuthorDID {
			rows, _, err := s.skyreaderRows(ctx, viewer, thinstore.NewFeedSelector(thinstore.FeedSubscribed, ""))
			if err != nil {
				return err
			}
			rows = slices.DeleteFunc(rows, func(row publications.Row) bool {
				if !isSkyreaderPrivate(row) {
					return true
				}
				return !slices.Contains(requested.PublicationSiteURLs, row.Scope.PublicationSiteURLs[0])
			})
			if len(rows) > 0 {
				args.limit = limit
				page, err := s.skyreaderPage(ctx, viewer, rows, args)
				if err != nil {
					return err
				}
				return httpx.OK(w, page.EntryListResponse)
			}
		}
	}
	var page thinstore.EntryListResponse
	err := s.db.Read(ctx, func(tx *sql.Tx) error {
		var err error
		page, err = listEntries(ctx, tx, viewer, []thinstore.PublicationScope{requestScope(r, viewer)}, args.filter, args.cursor, limit, false)
		return err
	})
	if err != nil {
		return feedFailure(w, r, err)
	}
	return httpx.OK(w, page)
}

type entryResponse struct {
	EntryID       string       `json:"entryId"`
	Title         string       `json:"title"`
	Summary       *string      `json:"summary,omitempty"`
	PublishedAt   isotime.Time `json:"publishedAt"`
	ThumbnailURL  *string      `json:"thumbnailUrl,omitempty"`
	IsRead        bool         `json:"isRead"`
	ContentHTML   *string      `json:"contentHtml,omitempty"`
	OriginalURL   *string      `json:"originalUrl,omitempty"`
	ContentLabels []string     `json:"contentLabels,omitempty"`
}

func (s *service) entry(w http.ResponseWriter, r *http.Request) error {
	if !r.URL.Query().Has("entryId") {
		return httpx.Errorf(http.StatusBadRequest, "Query requires `entryId`")
	}
	uri := httpx.Query(r, "entryId")
	if strings.HasPrefix(uri, "rssentry:private:") {
		return s.skyreaderDetail(w, r, uri)
	}
	ctx := r.Context()
	viewer := reqctx.ViewerDID(ctx)
	if s.verifyEntry != nil {
		present, err := s.verifyEntry(ctx, uri)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err == nil && !present {
			return httpx.Errorf(http.StatusNotFound, "Entry not found in AppView index")
		}
	}
	var result entryResponse
	err := s.db.Read(ctx, func(tx *sql.Tx) error {
		migrated, err := readAuthority(ctx, tx, viewer)
		if err != nil {
			return err
		}
		var created, render, author string
		var site *string
		var read, override bool
		err = tx.QueryRowContext(ctx, `SELECT ci.created_at, ci.render_json, ci.author_did, ci.publication_site,
			rm.subject_uri IS NOT NULL, uo.subject_uri IS NOT NULL FROM content_items ci
			LEFT JOIN read_marks rm ON rm.viewer_did=? AND rm.subject_uri=ci.uri
			LEFT JOIN appview_unread_overrides uo ON uo.viewer_did=? AND uo.subject_uri=ci.uri
			WHERE ci.uri=?`, viewer, viewer, uri).Scan(&created, &render, &author, &site, &read, &override)
		if err != nil {
			return err
		}
		position, err := time.Parse(time.RFC3339Nano, created)
		if err != nil {
			return err
		}
		if !migrated && !read && !override {
			read, err = floorReadState(ctx, tx, viewer, uri, author, site, position)
			if err != nil {
				return err
			}
		}
		item, fields, ok := makeEntry(uri, render, position, read)
		if !ok {
			return sql.ErrNoRows
		}
		content := fields.ContentHTML
		if content == nil {
			content = fields.Summary
		}
		result = entryResponse{
			item.EntryID, item.Title, item.Summary, isotime.Time{Time: item.PublishedAt}, item.ThumbnailURL, item.IsRead,
			content, item.OriginalURL, item.ContentLabels,
		}
		return nil
	})
	if errors.Is(err, sql.ErrNoRows) {
		return httpx.Errorf(http.StatusNotFound, "Entry not found in AppView index")
	}
	if err != nil {
		return err
	}
	return httpx.OK(w, result)
}

func floorReadState(ctx context.Context, tx *sql.Tx, viewer, uri, author string, site *string, position time.Time) (bool, error) {
	all, err := scopes(ctx, tx, viewer, "", "")
	if err != nil {
		return false, err
	}
	for _, scope := range all {
		if !thinstore.ContentMatchesScope(author, site, scope) {
			continue
		}
		var raw string
		var entryID *string
		err := tx.QueryRowContext(ctx, "SELECT read_floor_at,read_floor_uri FROM appview_publication_read_floors WHERE viewer_did=? AND publication_id=?",
			viewer, scope.PublicationID).Scan(&raw, &entryID)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return false, err
		}
		at, err := time.Parse(time.RFC3339Nano, raw)
		if err != nil {
			return false, err
		}
		if (thinstore.ReadWatermarkBoundary{CreatedAt: at, EntryID: entryID}).Contains(position, uri) {
			return true, nil
		}
	}
	return false, nil
}

func (s *service) unreadCounts(w http.ResponseWriter, r *http.Request) error {
	ctx := r.Context()
	viewer := reqctx.ViewerDID(ctx)
	ids := httpx.QueryAll(r, "publicationIds", true)
	requestedScope := requestScope(r, viewer)
	var candidatePrivate []publications.Row
	if personalspace.HasSubscriptionGrant(ctx, viewer) {
		records, err := personalspace.PrivateSubscriptionRecords(ctx, viewer)
		if err != nil {
			return err
		}
		for _, row := range publications.PrivateRSSRows(records) {
			if isSkyreaderPrivate(row) && (slices.Contains(ids, row.PublicationID) || (len(ids) == 0 && requestedScope.AuthorDID == thinstore.RssAuthorDID && slices.Contains(requestedScope.PublicationSiteURLs, row.Scope.PublicationSiteURLs[0]))) {
				candidatePrivate = append(candidatePrivate, row)
			}
		}
	}
	var privateRows []publications.Row
	var publicByID map[string]thinstore.PublicationScope
	if len(candidatePrivate) > 0 {
		if len(ids) > 0 {
			err := s.db.Read(ctx, func(tx *sql.Tx) error {
				all, err := scopes(ctx, tx, viewer, "", "")
				if err != nil {
					return err
				}
				publicByID = make(map[string]thinstore.PublicationScope, len(all))
				for _, scope := range all {
					publicByID[scope.PublicationID] = scope
				}
				return nil
			})
			if err != nil {
				return err
			}
		}
		for _, row := range candidatePrivate {
			if _, isPublic := publicByID[row.PublicationID]; !isPublic {
				privateRows = append(privateRows, row)
			}
		}
	}
	if len(privateRows) > privateFeedWindow {
		return httpx.Errorf(http.StatusBadRequest, "Request unread counts for at most eight private RSS publications at a time")
	}
	articles, unavailable, err := s.privateUnreadArticles(ctx, privateRows)
	if err != nil {
		return skyreaderFeedError(w, r, err)
	}
	result := map[string]int{}
	err = s.db.Read(ctx, func(tx *sql.Tx) error {
		var requested []thinstore.PublicationScope
		if len(ids) == 0 {
			requested = []thinstore.PublicationScope{requestedScope}
		} else {
			byID := publicByID
			if byID == nil {
				all, err := scopes(ctx, tx, viewer, "", "")
				if err != nil {
					return err
				}
				byID = make(map[string]thinstore.PublicationScope, len(all))
				for _, scope := range all {
					byID[scope.PublicationID] = scope
				}
			}
			for _, id := range ids {
				scope, ok := byID[id]
				if !ok {
					decoded, _ := url.PathUnescape(id)
					scope, ok = byID[decoded]
				}
				if ok {
					requested = append(requested, scope)
				}
			}
		}
		var err error
		result, err = counts(ctx, tx, viewer, requested)
		if err != nil {
			return err
		}
		return privateReadStates(ctx, tx, viewer, articles)
	})
	if err != nil {
		return err
	}
	for _, row := range privateRows {
		result[row.PublicationID] = 0
	}
	for _, a := range articles {
		if !a.item.IsRead {
			result[*a.item.PublicationID]++
		}
	}
	accuracy := "exact"
	if unavailable > 0 {
		accuracy = "estimated"
	}
	return httpx.OK(w, map[string]any{
		"counts":    result,
		"accuracy":  accuracy,
		"countedAt": time.Now().UTC().Format(time.RFC3339),
	})
}

func (s *service) putReadMark(w http.ResponseWriter, r *http.Request) error {
	var input thinstore.ReadMarkRequest
	if err := httpx.DecodeJSON(r, &input, 0); err != nil {
		return err
	}
	actedAt := time.Now()
	if input.ReadAt != nil {
		actedAt = *input.ReadAt
	}
	if err := changeReadMark(r.Context(), s.db, reqctx.ViewerDID(r.Context()), input.SubjectURI, actedAt, true); err != nil {
		return err
	}
	return emptyMutation(w, r)
}

func (s *service) deleteReadMark(w http.ResponseWriter, r *http.Request) error {
	var input thinstore.ReadMarkDeleteRequest
	if err := httpx.DecodeJSON(r, &input, 0); err != nil {
		return err
	}
	if err := changeReadMark(r.Context(), s.db, reqctx.ViewerDID(r.Context()), input.SubjectURI, time.Now(), false); err != nil {
		return err
	}
	return emptyMutation(w, r)
}

func emptyMutation(w http.ResponseWriter, r *http.Request) error {
	if strings.HasPrefix(r.URL.Path, "/xrpc/") {
		return httpx.OK(w, struct{}{})
	}
	w.WriteHeader(http.StatusOK)
	return nil
}

type bulkScope struct {
	Kind          string `json:"kind"`
	PublicationID string `json:"publicationId"`
	FolderRKey    string `json:"folderRkey"`
}

func (s *service) markAllRead(w http.ResponseWriter, r *http.Request) error {
	var body struct {
		Scope *bulkScope `json:"scope"`
	}
	if err := httpx.DecodeJSON(r, &body, 0); err != nil {
		return err
	}
	if body.Scope == nil || body.Scope.Kind == "" {
		return httpx.ErrBadRequest
	}
	ctx := r.Context()
	auth := reqctx.AuthFrom(ctx)
	requested, private, err := s.bulkSources(ctx, auth, *body.Scope)
	if err != nil {
		logMutationFailure(ctx, "markAllRead", "scope-resolution", "not_attempted", err)
		return err
	}
	result, err := markAll(ctx, s.db, auth.DID, requested, private...)
	if err != nil {
		return err
	}
	return httpx.OK(w, result)
}

func publicationScopes(viewer string, rows []publications.Row) []thinstore.PublicationScope {
	scopes := make([]thinstore.PublicationScope, 0, len(rows))
	seen := map[string]bool{}
	for _, row := range rows {
		if !seen[row.PublicationID] {
			scopes = append(scopes, thinstore.NewPublicationScope(viewer, row.PublicationID, row.Scope.AuthorDID,
				row.Scope.PublicationAtURI, row.Scope.PublicationScopeAtURIs, row.Scope.PublicationSiteURLs, nil, time.Time{}))
			seen[row.PublicationID] = true
		}
	}
	return scopes
}

func (s *service) purge(w http.ResponseWriter, r *http.Request) error {
	ctx := r.Context()
	viewer := reqctx.ViewerDID(ctx)
	err := s.db.Write(ctx, func(tx *sql.Tx) error {
		if err := requireLegacyWrite(ctx, tx, viewer); err != nil {
			return err
		}
		for _, table := range []string{"read_marks", "appview_unread_overrides", "appview_publication_read_floors",
			"appview_unread_counters", "sidebar_projection_cache"} {
			if _, err := tx.ExecContext(ctx, "DELETE FROM "+table+" WHERE viewer_did = ?", viewer); err != nil {
				return err
			}
		}
		return invalidateCaches(ctx, tx, viewer)
	})
	if err != nil {
		return err
	}
	return emptyMutation(w, r)
}

func (s *service) enrollSources(w http.ResponseWriter, r *http.Request) error {
	var body thinstore.EnrollRequest
	if err := httpx.DecodeJSON(r, &body, 0); err != nil {
		return err
	}
	if s.enroll == nil {
		return httpx.Status(http.StatusServiceUnavailable)
	}
	indexed, err := s.enroll(r.Context(), reqctx.AuthFrom(r.Context()), body)
	var partial *thinstore.EnrollmentPartialFailure
	if errors.As(err, &partial) {
		return enrollmentPartialResponse(w, partial)
	}
	if err != nil {
		return err
	}
	return httpx.OK(w, map[string]int{"indexed": indexed})
}
