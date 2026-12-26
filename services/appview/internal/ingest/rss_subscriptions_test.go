package ingest

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/personalspace"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

type subscriptionRepoFunc func(context.Context, *reqctx.Auth, atproto.ListRecordsParams) ([]atproto.RepoRecord, string, error)

func (f subscriptionRepoFunc) ListRecords(c context.Context, a *reqctx.Auth, p atproto.ListRecordsParams) ([]atproto.RepoRecord, string, error) {
	return f(c, a, p)
}

func TestRSSRefreshReadsStrictPublicSubscriptionsOncePerRequest(t *testing.T) {
	auth := &reqctx.Auth{DID: "did:plc:viewer", DPoPProof: "gateway-proof"}
	calls := 0
	service := Service{Repo: subscriptionRepoFunc(func(_ context.Context, forwarded *reqctx.Auth, p atproto.ListRecordsParams) ([]atproto.RepoRecord, string, error) {
		calls++
		if forwarded != nil || p.Repo != auth.DID || p.Collection != subscriptionCollection || !p.RequireResolvedRepository || p.Limit != 100 {
			t.Fatalf("incorrect authorization: auth=%v params=%+v", forwarded, p)
		}
		if p.Cursor == "" {
			return []atproto.RepoRecord{{Value: map[string]any{"feedUrl": "https://first.example/feed"}}}, "second", nil
		}
		if p.Cursor != "second" {
			t.Fatalf("unexpected cursor %q", p.Cursor)
		}
		return []atproto.RepoRecord{{Value: map[string]any{"feedUrl": "https://second.example/feed"}}}, "", nil
	})}
	ctx, err := service.PrepareRSSRefresh(t.Context(), auth)
	if err != nil {
		t.Fatal(err)
	}
	backoff := time.Now().Add(time.Hour)
	service.Store = &rssFailureStore{previous: &thinstore.RssFeedFetchMetadata{BackoffUntil: &backoff}}
	request := thinstore.EnrollRequest{FeedURLs: []string{
		" http://first.example/feed#part ", "https://first.example/feed", "first.example/feed", "https://unknown.example/feed",
	}}
	for range 8 {
		_, err := service.Enroll(ctx, auth, request)
		var partial *thinstore.EnrollmentPartialFailure
		if !errors.As(err, &partial) || len(partial.Failures) != 1 || partial.Failures[0].Host != "first.example" {
			t.Fatalf("expected one authorized, normalized feed per enrollment, got %+v", err)
		}
		feeds, err := service.rssSubscriptions(ctx, auth)
		if err != nil || len(feeds) != 2 || !feeds["https://first.example/feed"] {
			t.Fatalf("feeds=%v err=%v", feeds, err)
		}
	}
	if calls != 2 {
		t.Fatalf("subscription pages fetched %d times", calls)
	}
	if _, err := service.rssSubscriptions(ctx, &reqctx.Auth{DID: "did:plc:other"}); err == nil {
		t.Fatal("cross-viewer snapshot accepted")
	}
}

func TestRSSPreparedSubscriptionLookupDoesNotCopyTheFeedSet(t *testing.T) {
	auth := &reqctx.Auth{DID: "did:plc:viewer"}
	feeds := make(map[string]bool)
	for i := range 1000 {
		feeds[fmt.Sprintf("https://example.org/%d", i)] = true
	}
	ctx := context.WithValue(t.Context(), rssSubscriptionContextKey{}, rssSubscriptionSnapshot{viewer: auth.DID, feeds: feeds})
	service := Service{}
	allocs := testing.AllocsPerRun(100, func() {
		allowed, err := service.rssSubscriptions(ctx, auth)
		if err != nil || !allowed["https://example.org/999"] {
			t.Fatal("missing authorized feed", err)
		}
	})
	if allocs != 0 {
		t.Fatalf("prepared lookup allocated %v times per worker", allocs)
	}
}

func TestRSSRefreshSubscriptionFailuresNeverBecomeSuccessfulEmptyReads(t *testing.T) {
	failure := errors.New("PDS unavailable")
	service := Service{Repo: subscriptionRepoFunc(func(context.Context, *reqctx.Auth, atproto.ListRecordsParams) ([]atproto.RepoRecord, string, error) {
		return nil, "", failure
	})}
	auth := &reqctx.Auth{DID: "did:plc:viewer"}
	if _, err := service.PrepareRSSRefresh(t.Context(), auth); !errors.Is(err, failure) {
		t.Fatalf("preparation failure lost: %v", err)
	}
	if _, err := service.Enroll(t.Context(), auth, thinstore.EnrollRequest{FeedURLs: []string{"https://first.example/feed"}}); !errors.Is(err, failure) {
		t.Fatalf("enrollment failure lost: %v", err)
	}
	if _, err := service.PrepareRSSRefresh(t.Context(), nil); err == nil {
		t.Fatal("anonymous refresh authorized")
	}
}

func TestRSSRefreshRejectsCyclicOrTruncatedSubscriptionPagination(t *testing.T) {
	for _, cycle := range []bool{true, false} {
		t.Run(fmt.Sprint(cycle), func(t *testing.T) {
			calls := 0
			service := Service{Repo: subscriptionRepoFunc(func(context.Context, *reqctx.Auth, atproto.ListRecordsParams) ([]atproto.RepoRecord, string, error) {
				calls++
				cursor := fmt.Sprint(calls)
				if cycle {
					cursor = "repeat"
				}
				return nil, cursor, nil
			})}
			_, err := service.PrepareRSSRefresh(t.Context(), &reqctx.Auth{DID: "did:plc:viewer"})
			if !errors.Is(err, atproto.ErrRepoMalformedResponse) {
				t.Fatalf("unbounded pages accepted: %v", err)
			}
			if cycle && calls != 2 || !cycle && calls != 20 {
				t.Fatalf("unexpected page bound %d", calls)
			}
		})
	}
}

type privateSubscriptionRepoFunc func(context.Context, string, string) (readstate.SpaceJournalPage, error)

func (f privateSubscriptionRepoFunc) ListRecords(ctx context.Context, collection, cursor string) (readstate.SpaceJournalPage, error) {
	return f(ctx, collection, cursor)
}
func (f privateSubscriptionRepoFunc) GetRecord(context.Context, string, string) (*readstate.FetchedRecord, error) {
	return nil, errors.New("unexpected get")
}

func TestRSSSharedEnrollmentExcludesHistoricalPrivateSubscriptions(t *testing.T) {
	auth := &reqctx.Auth{DID: "did:plc:viewer"}
	calls := 0
	service := Service{Repo: subscriptionRepoFunc(func(context.Context, *reqctx.Auth, atproto.ListRecordsParams) ([]atproto.RepoRecord, string, error) {
		return []atproto.RepoRecord{{URI: "at://" + auth.DID + "/" + subscriptionCollection + "/public", Value: map[string]any{"feedUrl": "https://public.example/feed"}}}, "", nil
	})}
	private := privateSubscriptionRepoFunc(func(_ context.Context, collection, cursor string) (readstate.SpaceJournalPage, error) {
		calls++
		if collection != subscriptionCollection {
			t.Fatalf("wrong collection %s", collection)
		}
		value, _ := json.Marshal(map[string]any{"$type": subscriptionCollection, "feedUrl": "https://private.example/feed"})
		return readstate.SpaceJournalPage{Records: []readstate.FetchedRecord{{URI: "at:space/" + auth.DID + "/app.thesocialwire.personal/self/" + auth.DID + "/" + subscriptionCollection + "/private", JSON: value}}}, nil
	})
	ctx, err := service.PrepareRSSRefresh(personalspace.WithReader(t.Context(), auth.DID, private), auth)
	if err != nil {
		t.Fatal(err)
	}
	for range 8 {
		feeds, err := service.rssSubscriptions(ctx, auth)
		if err != nil || feeds["https://private.example/feed"] || !feeds["https://public.example/feed"] || len(feeds) != 1 {
			t.Fatalf("feeds=%v err=%v", feeds, err)
		}
	}
	if calls != 1 {
		t.Fatalf("private reads=%d", calls)
	}
}

func TestRSSPrivateReadFailuresDoNotFallBack(t *testing.T) {
	failure := errors.New("private credential expired")
	for _, test := range []struct {
		name string
		page readstate.SpaceJournalPage
		err  error
	}{
		{name: "remote", err: failure},
		{name: "malformed", page: readstate.SpaceJournalPage{Records: []readstate.FetchedRecord{{JSON: []byte(`{"$type":"other"}`)}}}, err: nil},
	} {
		t.Run(test.name, func(t *testing.T) {
			service := Service{Repo: subscriptionRepoFunc(func(context.Context, *reqctx.Auth, atproto.ListRecordsParams) ([]atproto.RepoRecord, string, error) {
				t.Fatal("public fallback")
				return nil, "", nil
			})}
			private := privateSubscriptionRepoFunc(func(context.Context, string, string) (readstate.SpaceJournalPage, error) { return test.page, test.err })
			auth := &reqctx.Auth{DID: "did:plc:viewer"}
			ctx := personalspace.WithReader(t.Context(), auth.DID, private)
			_, err := service.PrepareRSSRefresh(ctx, auth)
			expected := failure
			if test.name == "malformed" {
				expected = atproto.ErrRepoMalformedResponse
			}
			if !errors.Is(err, expected) {
				t.Fatalf("error=%v", err)
			}
			if _, err := service.Enroll(ctx, auth, thinstore.EnrollRequest{FeedURLs: []string{"https://private.example/feed"}}); !errors.Is(err, expected) {
				t.Fatalf("enroll error=%v", err)
			}
		})
	}
}

func TestRSSPrivateModeRequiresMatchingRequestCredential(t *testing.T) {
	db, err := sqlitedb.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Writer().ExecContext(t.Context(), `CREATE TABLE appview_personal_configuration(viewer_did TEXT PRIMARY KEY); INSERT INTO appview_personal_configuration VALUES('did:plc:viewer')`); err != nil {
		t.Fatal(err)
	}
	service := Service{HistoryDB: db, Repo: subscriptionRepoFunc(func(context.Context, *reqctx.Auth, atproto.ListRecordsParams) ([]atproto.RepoRecord, string, error) {
		t.Fatal("public fallback for migrated viewer")
		return nil, "", nil
	})}
	for _, ctx := range []context.Context{t.Context(), personalspace.WithReader(t.Context(), "did:plc:other", privateSubscriptionRepoFunc(func(context.Context, string, string) (readstate.SpaceJournalPage, error) {
		t.Fatal("other viewer credential used")
		return readstate.SpaceJournalPage{}, nil
	}))} {
		if _, err := service.PrepareRSSRefresh(ctx, &reqctx.Auth{DID: "did:plc:viewer"}); err == nil {
			t.Fatal("missing credential accepted")
		}
	}
}

func TestRSSPrivatePaginationIsBounded(t *testing.T) {
	for _, cycle := range []bool{false, true} {
		t.Run(fmt.Sprint(cycle), func(t *testing.T) {
			calls := 0
			private := privateSubscriptionRepoFunc(func(context.Context, string, string) (readstate.SpaceJournalPage, error) {
				calls++
				cursor := fmt.Sprint(calls)
				if cycle {
					cursor = "repeat"
				}
				return readstate.SpaceJournalPage{Cursor: cursor}, nil
			})
			auth := &reqctx.Auth{DID: "did:plc:viewer"}
			service := Service{}
			_, err := service.PrepareRSSRefresh(personalspace.WithReader(t.Context(), auth.DID, private), auth)
			if !errors.Is(err, atproto.ErrRepoMalformedResponse) {
				t.Fatalf("error=%v", err)
			}
			if cycle && calls != 2 || !cycle && calls != 400 {
				t.Fatalf("pages=%d", calls)
			}
		})
	}
}
