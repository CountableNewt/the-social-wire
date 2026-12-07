package reader

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

func TestFeedRefreshPreparesRSSAuthorizationOnceBeforeWorkers(t *testing.T) {
	db := testReaderDB(t)
	_, err := db.Writer().Exec(`INSERT INTO appview_viewer_feeds VALUES(?, 'subscribed','','2026-12-04T00:00:00Z')`, testViewer)
	if err != nil {
		t.Fatal(err)
	}
	for i := range 2 {
		id := fmt.Sprintf("rss:%d", i)
		_, err = db.Writer().Exec(`INSERT INTO appview_feed_publications VALUES(?,'subscribed','',?)`, testViewer, id)
		if err != nil {
			t.Fatal(err)
		}
		_, err = db.Writer().Exec(`INSERT INTO appview_publication_scopes VALUES(?,?,?,NULL,'[]',?,'[]','["subscribed"]','2026-12-04T00:00:00Z')`, testViewer, id, atproto.RSSAuthorDID, fmt.Sprintf(`["https://publisher%d.example/feed"]`, i))
		if err != nil {
			t.Fatal(err)
		}
	}
	type preparedKey struct{}
	var preparations, workers atomic.Int32
	s := &service{db: db, enroll: func(context.Context, *reqctx.Auth, thinstore.EnrollRequest) (int, error) {
		t.Error("unexpected enrollment fallback")
		return 0, nil
	},
		prepareRefresh: func(ctx context.Context, a *reqctx.Auth) (context.Context, error) {
			preparations.Add(1)
			if a.DID != testViewer {
				t.Error("viewer lost")
			}
			return context.WithValue(ctx, preparedKey{}, true), nil
		},
		refreshScope: func(ctx context.Context, _ *reqctx.Auth, _ thinstore.PublicationScope) (int, error) {
			workers.Add(1)
			if ctx.Value(preparedKey{}) != true {
				return 0, errors.New("authorization snapshot missing")
			}
			return 1, nil
		}}
	request := func() *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", "/xrpc/app.thesocialwire.appview.refreshFeed", strings.NewReader(`{"kind":"subscribed"}`))
		r = r.WithContext(reqctx.WithAuth(r.Context(), &reqctx.Auth{DID: testViewer}))
		w := httptest.NewRecorder()
		if err := s.refreshFeed(w, r); err != nil {
			t.Fatal(err)
		}
		return w
	}
	w := request()
	if preparations.Load() != 1 || workers.Load() != 2 || !strings.Contains(w.Body.String(), `"unavailable":0`) {
		t.Fatalf("incorrect refresh: preparation=%d workers=%d body=%s", preparations.Load(), workers.Load(), w.Body.String())
	}
	failure := errors.New("subscription authorization unavailable")
	s.prepareRefresh = func(context.Context, *reqctx.Auth) (context.Context, error) { return nil, failure }
	r := httptest.NewRequest("POST", "/xrpc/app.thesocialwire.appview.refreshFeed", strings.NewReader(`{"kind":"subscribed"}`))
	r = r.WithContext(reqctx.WithAuth(r.Context(), &reqctx.Auth{DID: testViewer}))
	w = httptest.NewRecorder()
	if err := s.refreshFeed(w, r); !errors.Is(err, failure) || w.Body.Len() != 0 || workers.Load() != 2 {
		t.Fatalf("failed preparation streamed false success: %v %s", err, w.Body.String())
	}
	s.prepareRefresh = func(context.Context, *reqctx.Auth) (context.Context, error) { return nil, context.DeadlineExceeded }
	r = httptest.NewRequest("POST", "/xrpc/app.thesocialwire.appview.refreshFeed", strings.NewReader(`{"kind":"subscribed"}`))
	r = r.WithContext(reqctx.WithAuth(r.Context(), &reqctx.Auth{DID: testViewer}))
	var temporary *httpx.Error
	if err := s.refreshFeed(w, r); !errors.As(err, &temporary) || temporary.Name != "FeedRefreshPreparationTimedOut" || temporary.Status != http.StatusServiceUnavailable || workers.Load() != 2 {
		t.Fatalf("unexpected timeout: %v", err)
	}
}
