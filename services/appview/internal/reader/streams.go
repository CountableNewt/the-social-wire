package reader

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/publications"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
	"golang.org/x/sync/errgroup"
	"slices"
)

func beginStream(w http.ResponseWriter) func(string, any) error {
	w.Header().Set("Content-Type", "application/x-ndjson")
	if w.Header().Get("Cache-Control") == "" {
		w.Header().Set("Cache-Control", "no-cache")
	}
	encoder := json.NewEncoder(w)
	encoder.SetEscapeHTML(false)
	controller := http.NewResponseController(w)
	return func(kind string, payload any) error {
		if err := encoder.Encode(map[string]any{"kind": kind, kind: payload}); err != nil {
			return err
		}
		return controller.Flush()
	}
}

func (s *service) bootstrap(w http.ResponseWriter, r *http.Request) error {
	ctx := r.Context()
	auth := reqctx.AuthFrom(ctx)
	sidebar, err := s.publications.Cached(ctx, auth.DID)
	if err != nil {
		return err
	}
	source := "projection_cache"
	if sidebar == nil {
		source = "live_projection"
		sidebar, err = s.publications.Load(ctx, auth, false)
		if err != nil {
			return err
		}
	}
	var lists <-chan standardListsResponse
	if s.lists != nil && httpx.Query(r, "includeLists") == "true" {
		ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
		finished := make(chan struct{})
		defer func() { cancel(); <-finished }()
		response := make(chan standardListsResponse, 1)
		lists = response
		go func() {
			defer close(finished)
			defer close(response)
			if result, err := s.lists.list(ctx, auth.DID, false); err == nil {
				result.Lists = enrichListsFromSidebar(result.Lists, sidebar)
				response <- result
			}
		}()
	}
	emit := beginStream(w)
	if err := emit("sidebarPriority", sidebar.Priority()); err != nil {
		return err
	}
	// Bootstrap stays bounded: private content is fetched on selection. Exclude
	// its unknown counts from the exact replacement set until explicitly requested.
	projectedRows := make([]publications.Row, 0, len(sidebar.AllRows))
	for _, row := range sidebar.AllRows {
		if !isSkyreaderPrivate(row) {
			projectedRows = append(projectedRows, row)
		}
	}
	requested := publicationScopes(auth.DID, projectedRows)
	for _, warm := range s.bootstrapHooks {
		publicAuthors := make([]thinstore.PublicationScope, 0, len(requested))
		for _, scope := range requested {
			if scope.AuthorDID != atproto.RSSAuthorDID {
				publicAuthors = append(publicAuthors, scope)
			}
		}
		warm(publicAuthors)
	}
	// Finish the shared database snapshot before flushing to the client. A slow
	// response consumer must not hold a pooled Turso connection between events.
	var unread map[string]int
	var selectedID string
	var page thinstore.EntryListResponse
	err = s.db.Read(ctx, func(tx *sql.Tx) error {
		matched, migrated, err := readerScopeSnapshot(ctx, tx, auth.DID, requested)
		if err != nil {
			return err
		}
		unread, err = countMatchedScopes(ctx, tx, auth.DID, requested, matched, migrated)
		if err != nil {
			return err
		}
		ordered := append(append(append([]publications.Row{}, sidebar.OwnRows...), sidebar.UnfolderedRows...), sidebar.FollowingRows...)
		for _, row := range ordered {
			if unread[row.PublicationID] <= 0 {
				continue
			}
			selectedID = row.PublicationID
			selected := make([]feedMatch, 0, 1)
			for _, scope := range matched {
				if scope.PublicationID == selectedID {
					selected = append(selected, scope)
				}
			}
			page, err = listMatchedEntries(ctx, tx, auth.DID, selected, thinstore.FilterAll, nil, 50, false, migrated)
			return err
		}
		return nil
	})
	if err != nil {
		return emit("error", map[string]string{"message": "The reader projection could not be loaded."})
	}
	replace := make([]string, 0, len(requested))
	for _, scope := range requested {
		replace = append(replace, scope.PublicationID)
		if unread[scope.PublicationID] == 0 {
			delete(unread, scope.PublicationID)
		}
	}
	if err := emit("unreadCounts", map[string]any{"counts": unread, "replacePublicationIds": replace, "accuracy": "exact", "countedAt": time.Now().UTC().Format(time.RFC3339)}); err != nil {
		return err
	}
	if err := emit("sidebarFolders", map[string]any{"folderSections": sidebar.FolderSections, "allPublicationRows": sidebar.AllRows}); err != nil {
		return err
	}
	if selectedID != "" {
		if err := emit("selectedPublication", map[string]string{"publicationId": selectedID}); err != nil {
			return err
		}
		if err := emit("entriesPage", struct {
			thinstore.EntryListResponse
			PublicationID string `json:"publicationId"`
			Source        string `json:"source"`
		}{page, selectedID, "live_projection"}); err != nil {
			return err
		}
	}

	if lists != nil {
		if result, ok := <-lists; ok {
			if err := emit("lists", result); err != nil {
				return err
			}
		}
	}
	if err := emit("done", map[string]string{"refreshedAt": sidebar.RefreshedAt, "source": source}); err != nil {
		return err
	}
	return nil
}

// Only preparation failures can be retried without replaying source workers.
func refreshPreparationError(err error) error {
	if errors.Is(err, context.DeadlineExceeded) {
		return &httpx.Error{Status: http.StatusServiceUnavailable, Name: "FeedRefreshPreparationTimedOut", Message: "Feed refresh timed out before checking publications. Please retry.", Err: err}
	}
	return err
}

func (s *service) refreshFeed(w http.ResponseWriter, r *http.Request) error {
	var body struct {
		Kind string `json:"kind"`
		ID   string `json:"id"`
	}
	if err := httpx.DecodeJSON(r, &body, 0); err != nil {
		return err
	}
	kind, ok := thinstore.ParseFeedKind(body.Kind)
	if !ok {
		return invalidFeed(w, r, "Input requires a valid `kind`")
	}
	selector := thinstore.NewFeedSelector(kind, body.ID)
	if kind.RequiresID() && selector.ID == "" {
		return invalidFeed(w, r, "Input requires `id` for this feed kind")
	}
	if s.enroll == nil {
		return httpx.Status(http.StatusServiceUnavailable)
	}
	ctx := r.Context()
	auth := reqctx.AuthFrom(ctx)
	var requested []thinstore.PublicationScope
	rows, handled, err := s.skyreaderRows(ctx, auth.DID, selector)
	if err != nil {
		return refreshPreparationError(err)
	}
	if handled {
		// Private publishers are read when the client reopens the feed, at most
		// privateFeedTTL stale.
		// A background refresh must never enroll them in shared ingestion.
		requested = publicationScopes(auth.DID, slices.DeleteFunc(slices.Clone(rows), isSkyreaderPrivate))
	} else {
		requested, err = scopes(ctx, s.db.Reader(), auth.DID, string(kind), selector.ID)
		if err != nil {
			return refreshPreparationError(err)
		}
	}
	if s.prepareRefresh != nil {
		for _, scope := range requested {
			if scope.AuthorDID == atproto.RSSAuthorDID {
				ctx, err = s.prepareRefresh(ctx, auth)
				if err != nil {
					return refreshPreparationError(err)
				}
				break
			}
		}
	}
	emit := beginStream(w)
	if err := emit("started", map[string]int{"total": len(requested)}); err != nil {
		return err
	}
	type checked struct {
		id      string
		indexed int
		err     error
	}
	results := make(chan checked, len(requested))
	ctx, cancel := context.WithCancel(ctx)
	finished := make(chan struct{})
	defer func() { cancel(); <-finished }()
	group, ctx := errgroup.WithContext(ctx)
	group.SetLimit(8)
	go func() {
		defer close(finished)
		for _, scope := range requested {
			group.Go(func() error {
				input := thinstore.EnrollRequest{AuthorDIDs: []string{scope.AuthorDID}}
				if scope.AuthorDID == atproto.RSSAuthorDID {
					input = thinstore.EnrollRequest{FeedURLs: scope.PublicationSiteURLs}
				}
				var indexed int
				var err error
				if s.refreshScope != nil {
					indexed, err = s.refreshScope(ctx, auth, scope)
				} else {
					indexed, err = s.enroll(ctx, auth, input)
				}
				results <- checked{scope.PublicationID, indexed, err}
				return nil
			})
		}
		_ = group.Wait()
		close(results)
	}()

	var indexed, unavailable, completed int
	for result := range results {
		status := "checked"
		if result.err != nil {
			status = "unavailable"
			unavailable++
		} else if result.indexed > 0 {
			status = "updated"
		}
		indexed += result.indexed
		completed++
		if err := emit("publication", map[string]any{"publicationId": result.id, "status": status,
			"indexed": result.indexed, "completed": completed, "total": len(requested)}); err != nil {
			return err
		}
	}
	return emit("done", map[string]int{"indexed": indexed, "unavailable": unavailable, "total": len(requested)})
}
