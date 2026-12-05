package personalspace

import (
	"context"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
)

type contextKey struct{}
type viewerReader struct {
	viewer string
	reader readstate.SpaceJournalRepository
}

func WithReader(ctx context.Context, viewer string, reader readstate.SpaceJournalRepository) context.Context {
	return context.WithValue(ctx, contextKey{}, viewerReader{viewer, reader})
}

func FromContext(ctx context.Context, viewer string) readstate.SpaceJournalRepository {
	value, ok := ctx.Value(contextKey{}).(viewerReader)
	if !ok || value.viewer != viewer {
		return nil
	}
	return value.reader
}
