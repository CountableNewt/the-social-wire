package ingest

import (
	"context"
	"errors"
	"fmt"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
	"testing"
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
	for range 8 {
		feeds, err := service.rssSubscriptions(ctx, auth)
		if err != nil || len(feeds) != 2 {
			t.Fatalf("feeds=%v err=%v", feeds, err)
		}
		delete(feeds, "https://first.example/feed")
	}
	if calls != 2 {
		t.Fatalf("subscription pages fetched %d times", calls)
	}
	if _, err := service.rssSubscriptions(ctx, &reqctx.Auth{DID: "did:plc:other"}); err == nil {
		t.Fatal("cross-viewer snapshot accepted")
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
