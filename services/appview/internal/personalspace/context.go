package personalspace

import (
	"context"
	"slices"
	"sync"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
)

type contextKey struct{}
type viewerReader struct {
	viewer        string
	reader        readstate.SpaceJournalRepository
	subscriptions func() ([]atproto.RepoRecord, error)
}

func WithReader(ctx context.Context, viewer string, reader readstate.SpaceJournalRepository) context.Context {
	list := sync.OnceValues(func() ([]atproto.RepoRecord, error) {
		return historicalConfiguration(ctx, reader, atproto.CollectionSkyreaderSubscription)
	})
	return context.WithValue(ctx, contextKey{}, viewerReader{viewer, reader, list})
}

func FromContext(ctx context.Context, viewer string) readstate.SpaceJournalRepository {
	value, ok := ctx.Value(contextKey{}).(viewerReader)
	if !ok || value.viewer != viewer {
		return nil
	}
	return value.reader
}

// An exchanged Skyreader grant is separate from the Social Wire personal grant.
// The listing and any error live only for the authenticated request.
type skyreaderKey struct{}
type skyreaderGrant struct {
	viewer  string
	records func() ([]atproto.RepoRecord, error)
	listed  func() bool
}

func WithSkyreaderReader(ctx context.Context, viewer string, reader readstate.SpaceJournalRepository) context.Context {
	records := sync.OnceValues(func() ([]atproto.RepoRecord, error) {
		return historicalConfiguration(ctx, reader, atproto.CollectionSkyreaderSubscription)
	})
	listed := func() bool { return true }
	if result, ok := reader.(interface{ ListedRepository() bool }); ok {
		listed = result.ListedRepository
	}
	return context.WithValue(ctx, skyreaderKey{}, skyreaderGrant{viewer, records, listed})
}

func SkyreaderRecords(ctx context.Context, viewer string) ([]atproto.RepoRecord, error) {
	grant, ok := ctx.Value(skyreaderKey{}).(skyreaderGrant)
	if !ok || grant.viewer != viewer {
		return nil, nil
	}
	return grant.records()
}

func HasSkyreaderGrant(ctx context.Context, viewer string) bool {
	grant, ok := ctx.Value(skyreaderKey{}).(skyreaderGrant)
	return ok && grant.viewer == viewer
}

func legacySubscriptions(ctx context.Context, viewer string) ([]atproto.RepoRecord, error) {
	grant, _ := ctx.Value(contextKey{}).(viewerReader)
	if grant.viewer != viewer || grant.subscriptions == nil {
		return nil, nil
	}
	return grant.subscriptions()
}

func PrivateSubscriptionRecords(ctx context.Context, viewer string) ([]atproto.RepoRecord, error) {
	historical, err := legacySubscriptions(ctx, viewer)
	if err != nil {
		return nil, err
	}
	external, err := SkyreaderRecords(ctx, viewer)
	if err != nil {
		return nil, err
	}
	return slices.Concat(external, historical), nil
}

func HasSubscriptionGrant(ctx context.Context, viewer string) bool {
	return HasSkyreaderGrant(ctx, viewer) || FromContext(ctx, viewer) != nil
}

func SkyreaderExists(ctx context.Context, viewer string) bool {
	grant, ok := ctx.Value(skyreaderKey{}).(skyreaderGrant)
	return ok && grant.viewer == viewer && grant.listed()
}
