package podcasts

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

const rpcPrefix = "/xrpc/app.thesocialwire.podcast."

// PublicRecords reads public repository records for protocol-native shows and
// published clips.
type PublicRecords interface {
	GetRecordByATURI(context.Context, *reqctx.Auth, string) (map[string]any, error)
	ListRecords(context.Context, *reqctx.Auth, atproto.ListRecordsParams) ([]atproto.RepoRecord, string, error)
	Resolver() *atproto.Resolver
}

// Service serves the public podcast catalog. Clients play audio from the
// publisher, keep listener state in their personal Space and render clips on
// device; nothing here proxies full episodes or stores private feeds.
type Service struct {
	Database  *sqlitedb.DB
	Repo      PublicRecords
	Directory *Directory
	Media     *atproto.MediaFetcher
	Now       func() time.Time
}

// New returns a Service using the process-wide public fetcher and directory.
func New(db *sqlitedb.DB, repo PublicRecords) *Service {
	return &Service{Database: db, Repo: repo, Directory: NewDirectory(atproto.PublicMedia), Media: atproto.PublicMedia, Now: time.Now}
}

// Register mounts authenticated catalog routes and the public clip reader.
func (s *Service) Register(protected *httpx.Group, router *httpx.Router) {
	protected.Post(rpcPrefix+"resolveShow", catalogHandler(s.resolveRoute))
	protected.Post(rpcPrefix+"resolvePrivateShow", s.resolvePrivateRoute)
	protected.Post(rpcPrefix+"putSubscriptions", catalogHandler(s.putSubscriptions))
	protected.Post(rpcPrefix+"findPodcasts", s.findPodcasts)
	protected.Get(rpcPrefix+"getEpisodes", catalogHandler(s.episodes))
	protected.Get(rpcPrefix+"getChapters", s.chapters)
	protected.Get(rpcPrefix+"getTranscript", s.transcript)
	protected.Get(rpcPrefix+"getClipSource", s.clipSource)
	group := router.Group(httpx.XRPCErrors())
	group.Get(rpcPrefix+"getPublicClip", s.publicClip)
}

// Keep database deadlines distinguishable from application failures. Never
// retry an uncertain catalog write or expose a database error to the client.
func catalogHandler(next httpx.Handler) httpx.Handler {
	return func(w http.ResponseWriter, r *http.Request) error {
		err := next(w, r)
		if errors.Is(err, context.DeadlineExceeded) && httpx.StatusOf(err) == http.StatusInternalServerError {
			return &httpx.Error{Status: http.StatusGatewayTimeout, Err: err}
		}
		return err
	}
}

func (s *Service) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

func (s *Service) unixNow() float64 { return float64(s.now().UnixMicro()) / 1e6 }

func (s *Service) media() *atproto.MediaFetcher {
	if s.Media != nil {
		return s.Media
	}
	return atproto.PublicMedia
}

func viewerOf(r *http.Request) (string, error) {
	viewer := reqctx.ViewerDID(r.Context())
	if viewer == "" {
		return "", httpx.ErrUnauthorized
	}
	return viewer, nil
}

func privateCache(w http.ResponseWriter) { w.Header().Set("Cache-Control", "private, no-store") }
