package reader

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/personalspace"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
)

const (
	readStateStatusPath      = "/xrpc/app.thesocialwire.appview.getReadStateStatus"
	readStateRefreshInterval = 60 * time.Second
	readStateRetryInterval   = 30 * time.Second
	readStateBackoffLimit    = 1000
)

// reconcileState coalesces background PDS manifest checks per viewer.
type reconcileState struct {
	mu           sync.Mutex
	running      map[string]struct{}
	retryAfter   map[string]time.Time
	refreshAfter map[string]time.Time
}

// readsProjection reports whether a route serves the viewer's read-state
// projection. Export and authenticated repair controls remain available while
// the projection rebuilds; gating confirmation would prevent recovery itself.
func readsProjection(path string) bool {
	switch path {
	case readStateStatusPath, "/xrpc/app.thesocialwire.appview.exportReadState",
		"/xrpc/app.thesocialwire.appview.beginSpaceReadState",
		"/xrpc/app.thesocialwire.appview.confirmSpaceReadState",
		"/xrpc/app.thesocialwire.appview.confirmReadState":
		return false
	case "/v1/publications/sidebar", "/v1/publications/refresh",
		"/xrpc/app.thesocialwire.publication.getSidebar", "/xrpc/app.thesocialwire.publication.refreshSidebar":
		return true
	}
	return strings.HasPrefix(path, "/v1/appview/") || strings.HasPrefix(path, "/xrpc/app.thesocialwire.appview.")
}

func publicListMetadata(path string) bool {
	switch path {
	case "/v1/lists", "/v1/lists/search", "/v1/lists/resolve", "/v1/lists/refresh":
		return true
	}
	return false
}

// Configuration credentials are independent of history readiness. Public list
// metadata can be served while history rebuilds, with private sidebar enrichment.
func usesPersonalConfiguration(path string) bool {
	switch path {
	case "/v1/publications/sidebar", "/v1/publications/refresh", "/v1/appview/bootstrap-stream",
		"/v1/appview/mark-all-read", "/v1/appview/enroll",
		"/xrpc/app.thesocialwire.appview.enrollSources", "/xrpc/app.thesocialwire.appview.refreshFeed",
		"/xrpc/app.thesocialwire.publication.getSidebar", "/xrpc/app.thesocialwire.publication.refreshSidebar",
		"/xrpc/app.thesocialwire.appview.getReadAgeOptions", "/xrpc/app.thesocialwire.appview.markReadBefore",
		"/xrpc/app.thesocialwire.appview.prepareReadState", "/xrpc/app.thesocialwire.appview.markAllRead":
		return true
	}
	return publicListMetadata(path)
}

func usesSkyreaderSubscriptions(path string) bool {
	switch path {
	case "/v1/appview/feed", "/xrpc/app.thesocialwire.appview.getFeed",
		"/v1/appview/entries", "/xrpc/app.thesocialwire.appview.listEntries", "/v1/appview/entry", "/xrpc/app.thesocialwire.appview.getEntry",
		"/v1/appview/unread-counts", "/xrpc/app.thesocialwire.appview.getUnreadCounts":
		return true
	}
	return usesPersonalConfiguration(path) && !publicListMetadata(path)
}

// requireReadState runs after authentication and before cached bootstrap/feed
// responses begin. Status still answers while the projection is not ready.
func (s *service) requireReadState(next httpx.Handler) httpx.Handler {
	return func(w http.ResponseWriter, r *http.Request) error {
		auth := reqctx.AuthFrom(r.Context())
		if auth == nil {
			return next(w, r)
		}
		if token := r.Header.Get(personalspace.SkyreaderDelegationHeader); token != "" && usesSkyreaderSubscriptions(r.URL.Path) {
			if len(token) > 32768 || s.publications == nil || s.publications.Repository() == nil {
				return httpx.Status(http.StatusBadRequest)
			}
			setFeedPhase(r.Context(), "skyreader_auth")
			reader, err := personalspace.NewSkyreaderReader(r.Context(), s.publications.Repository().Resolver(), auth.DID, token)
			if err == nil {
				r = r.WithContext(personalspace.WithSkyreaderReader(r.Context(), auth.DID, reader))
				w.Header().Set("Cache-Control", "private, no-store")
			} else {
				var failure *personalspace.RequestError
				if !errors.As(err, &failure) || (failure.Code != "SpaceNotFound" && failure.Code != "SpaceDeleted" && failure.Code != "XRPCNotSupported") {
					logSpaceAuthorizationFailure(r, "skyreader", err)
					return httpx.Errorf(http.StatusBadGateway, "Skyreader subscription authorization failed")
				}
			}
		}
		if token := r.Header.Get("X-ATProto-Space-Delegation"); token != "" && (usesPersonalConfiguration(r.URL.Path) || usesSkyreaderSubscriptions(r.URL.Path)) {
			if len(token) > 32768 || s.publications == nil || s.publications.Repository() == nil {
				return httpx.Status(http.StatusBadRequest)
			}
			setFeedPhase(r.Context(), "personal_auth")
			reader, err := personalspace.NewReader(r.Context(), s.publications.Repository().Resolver(), auth.DID, token)
			if err != nil {
				logSpaceAuthorizationFailure(r, "personal", err)
				return httpx.Errorf(http.StatusBadGateway, "Personal configuration authorization failed")
			}
			r = r.WithContext(personalspace.WithReader(r.Context(), auth.DID, reader))
			// List records are public PDS data. Their optional sidebar details
			// check the request credential separately and never update configuration.
			if publicListMetadata(r.URL.Path) {
				return next(w, r)
			}
			setFeedPhase(r.Context(), "configuration")
			if err := s.rememberPersonalConfiguration(r.Context(), auth.DID); err != nil {
				if r.URL.Path == "/xrpc/app.thesocialwire.appview.refreshFeed" {
					return refreshPreparationError(err)
				}
				return err
			}
		}
		if !readsProjection(r.URL.Path) {
			return next(w, r)
		}
		setFeedPhase(r.Context(), "read_state")
		status, err := pdsStatusFromPool(r.Context(), s.db.Reader(), auth.DID)
		if err == nil {
			s.reconcileForRequest(r.Context(), auth.DID, status)
		} else {
			logDatabaseFailure(r.Context(), "read-state-status", err)
			if r.URL.Path == "/xrpc/app.thesocialwire.appview.refreshFeed" && errors.Is(err, context.DeadlineExceeded) {
				return refreshPreparationError(err)
			}
		}
		if err == nil && status.ProjectionReady {
			return next(w, r)
		}
		return feedError(w, r, http.StatusServiceUnavailable, "ReadStateNotReady", "Read state is syncing. Please retry shortly.", true)
	}
}

// Once private configuration is recorded, feed reads need no writer lock.
func (s *service) rememberPersonalConfiguration(ctx context.Context, did string) error {
	var known bool
	if err := s.db.Reader().QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM appview_personal_configuration WHERE viewer_did=?)", did).Scan(&known); err != nil || known {
		return err
	}
	_, err := s.db.Writer().ExecContext(ctx, "INSERT OR IGNORE INTO appview_personal_configuration VALUES(?)", did)
	return err
}

// reconcile verifies a PDS-authoritative viewer's current manifest in the
// background: promptly while the projection is not ready, and at most once a
// minute while it is, so PDS writes whose confirmation never arrived converge.
func (s *service) reconcile(viewer string, status readstate.Status) {
	if status.Storage == "space" || status.ManifestCID == nil || s.generationFetcher == nil || !s.claimReconcile(viewer, status.ProjectionReady, time.Now()) {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		record, err := s.generationFetcher.Fetch(ctx, viewer, readstate.ManifestCollection, "self", nil)
		if err == nil && record.CID == "" {
			err = readstate.ErrIncompleteGeneration
		}
		if err == nil && (!status.ProjectionReady || record.CID != *status.ManifestCID) {
			_, err = s.confirmGeneration(ctx, viewer, record.CID, nil)
		}
		s.finishReconcile(viewer, err)
	}()
}

func (s *service) claimReconcile(viewer string, ready bool, now time.Time) bool {
	state := &s.reconciles
	state.mu.Lock()
	defer state.mu.Unlock()
	if _, running := state.running[viewer]; running {
		return false
	}
	if now.Before(state.retryAfter[viewer]) || (ready && now.Before(state.refreshAfter[viewer])) {
		return false
	}
	select {
	case s.recoverySlots <- struct{}{}:
	default:
		return false
	}
	if state.running == nil {
		state.running = map[string]struct{}{}
	}
	state.running[viewer] = struct{}{}
	return true
}

func (s *service) finishReconcile(viewer string, err error) {
	state := &s.reconciles
	state.mu.Lock()
	defer state.mu.Unlock()
	delete(state.running, viewer)
	<-s.recoverySlots
	now := time.Now()
	if err != nil {
		state.retryAfter = withBackoff(state.retryAfter, viewer, now, now.Add(readStateRetryInterval))
		return
	}
	delete(state.retryAfter, viewer)
	state.refreshAfter = withBackoff(state.refreshAfter, viewer, now, now.Add(readStateRefreshInterval))
}

// withBackoff records a viewer's next attempt and keeps the map bounded.
func withBackoff(backoff map[string]time.Time, viewer string, now, next time.Time) map[string]time.Time {
	if backoff == nil {
		backoff = map[string]time.Time{}
	}
	if len(backoff) >= readStateBackoffLimit {
		for key, at := range backoff {
			if !at.After(now) {
				delete(backoff, key)
			}
		}
		for key := range backoff {
			if len(backoff) < readStateBackoffLimit {
				break
			}
			delete(backoff, key)
		}
	}
	backoff[viewer] = next
	return backoff
}

// Serverless requests only enqueue durable work; no detached network request is
// needed to repair a public PDS generation after this response has completed.
func (s *service) reconcileForRequest(ctx context.Context, viewer string, status readstate.Status) {
	if !s.durableRecovery {
		s.reconcile(viewer, status)
		return
	}
	if status.Storage == "space" || status.ManifestCID == nil || s.generationFetcher == nil {
		return
	}
	if err := enqueueRecovery(ctx, s.db, viewer, time.Now()); err != nil {
		slog.Default().Warn("Read-state recovery enqueue deferred")
	}
}

// The client sees one generic 502; keep the bounded upstream status and code
// so hosted logs distinguish throttling, expired grants and transport faults.
func logSpaceAuthorizationFailure(r *http.Request, space string, err error) {
	status, code := 0, "Transport"
	var failure *personalspace.RequestError
	if errors.As(err, &failure) {
		status, code = failure.Status, failure.Code
	} else if errors.Is(err, context.DeadlineExceeded) || errors.Is(err, context.Canceled) {
		code = "Timeout"
	}
	slog.WarnContext(r.Context(), "Space authorization failed", "space", space,
		"upstream_status", status, "upstream_code", code)
}
