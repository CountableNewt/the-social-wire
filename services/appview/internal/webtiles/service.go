package webtiles

import (
	"container/list"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"golang.org/x/sync/singleflight"
)

const (
	tileCacheTTL      = 5 * time.Minute
	maxTileCacheItems = 512
	fetchTimeout      = 12 * time.Second
)

type cachedTile struct {
	meta    TileMetadata
	expires time.Time
}

type blobEntry struct {
	key  string
	data []byte
}

// Service resolves DASL Web Tile manifests and serves CID-verified blobs from
// author PDSes with SSRF protection, byte caps, and bounded caching.
type Service struct {
	logger       *slog.Logger
	resolveDID   func(context.Context, string) (string, error)
	resolvePDS   func(context.Context, string) (string, error)
	getRecord    func(context.Context, string, string, string) (*atproto.RepoRecord, error)
	fetchBlob    func(context.Context, string, string, string) ([]byte, error)
	fetchIndex   func(context.Context, string) ([]byte, error)
	tileFlights  singleflight.Group
	blobFlights  singleflight.Group
	dirFlights   singleflight.Group
	permits      chan struct{}
	tileMu       sync.Mutex
	tileCache    map[string]cachedTile
	blobMu       sync.Mutex
	blobCache    map[string]*list.Element
	blobLRU      *list.List
	blobCacheLen int64
	dirMu        sync.Mutex
	dirCache     map[string]cachedDirectory
}

// Register mounts the authenticated Web Tiles XRPC query endpoints.
func Register(group *httpx.Group, repo *atproto.RepoClient, logger *slog.Logger) {
	service := NewService(repo, logger)
	group.Get("/xrpc/app.thesocialwire.tile.getTile", service.handleGetTile)
	group.Get("/xrpc/app.thesocialwire.tile.getTileResource", service.handleGetTileResource)
	group.Get("/xrpc/app.thesocialwire.tile.listTiles", service.handleListTiles)
}

// NewService constructs a Web Tiles resolver backed by repo.
func NewService(repo *atproto.RepoClient, logger *slog.Logger) *Service {
	if logger == nil {
		logger = slog.Default()
	}
	return &Service{
		logger:     logger,
		resolveDID: repo.Resolver().ResolveRepoDID,
		resolvePDS: repo.Resolver().ResolvePDSBase,
		getRecord: func(ctx context.Context, did, rkey, cid string) (*atproto.RepoRecord, error) {
			return repo.GetRecordWithMetadata(ctx, nil, did, CollectionNSID, rkey, cid)
		},
		fetchBlob:  defaultFetchBlob,
		fetchIndex: defaultFetchIndex,
		permits:    make(chan struct{}, 16),
		tileCache:  make(map[string]cachedTile),
		blobCache:  make(map[string]*list.Element),
		blobLRU:    list.New(),
		dirCache:   make(map[string]cachedDirectory),
	}
}

func (s *Service) handleGetTile(w http.ResponseWriter, r *http.Request) error {
	ctx, cancel := context.WithTimeout(r.Context(), fetchTimeout)
	defer cancel()
	if reqctx.ViewerDID(ctx) == "" {
		return tileError(w, http.StatusUnauthorized, "AuthenticationRequired", "Authentication is required")
	}
	rawURI := strings.TrimSpace(r.URL.Query().Get("uri"))
	rawCID := strings.TrimSpace(r.URL.Query().Get("cid"))
	if len(rawCID) > 128 {
		return tileError(w, http.StatusBadRequest, "InvalidRequest", "Invalid tile CID")
	}
	meta, err := s.ResolveTile(ctx, rawURI, rawCID)
	switch {
	case errors.Is(err, ErrInvalidRequest):
		return tileError(w, http.StatusBadRequest, "InvalidRequest", "Invalid web tile URI")
	case errors.Is(err, ErrTileNotFound):
		return tileError(w, http.StatusNotFound, "NotFound", "Web tile not found")
	case errors.Is(err, ErrInvalidTile):
		return tileError(w, http.StatusUnprocessableEntity, "InvalidTile", "Web tile manifest is invalid or exceeds limits")
	case err != nil:
		return tileError(w, http.StatusBadGateway, "UpstreamUnavailable", "Web tile is temporarily unavailable")
	}
	w.Header().Set("Cache-Control", "private, max-age=300")
	return httpx.OK(w, meta)
}

func (s *Service) handleGetTileResource(w http.ResponseWriter, r *http.Request) error {
	ctx, cancel := context.WithTimeout(r.Context(), fetchTimeout)
	defer cancel()
	if reqctx.ViewerDID(ctx) == "" {
		return tileError(w, http.StatusUnauthorized, "AuthenticationRequired", "Authentication is required")
	}
	did := strings.TrimSpace(r.URL.Query().Get("did"))
	cid := strings.TrimSpace(r.URL.Query().Get("cid"))
	if !strings.HasPrefix(did, "did:") || len(did) > 256 || !validRepoToken(did) {
		return tileError(w, http.StatusBadRequest, "InvalidRequest", "Invalid repository DID")
	}
	data, err := s.ResolveResource(ctx, did, cid)
	switch {
	case errors.Is(err, ErrInvalidRequest):
		return tileError(w, http.StatusBadRequest, "InvalidRequest", "Invalid web tile resource parameters")
	case errors.Is(err, ErrTileNotFound):
		return tileError(w, http.StatusNotFound, "NotFound", "Web tile resource not found")
	case errors.Is(err, ErrIntegrityMismatch):
		return tileError(w, http.StatusPreconditionRequired, "IntegrityMismatch", "Web tile resource failed CID integrity check")
	case errors.Is(err, ErrInvalidTile):
		return tileError(w, http.StatusUnprocessableEntity, "InvalidTile", "Web tile resource exceeds size limit")
	case err != nil:
		return tileError(w, http.StatusBadGateway, "UpstreamUnavailable", "Web tile resource is temporarily unavailable")
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
	w.Header().Set("Cache-Control", "private, max-age=86400, immutable")
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, err = w.Write(data)
		return err
	}
	return nil
}

func tileError(w http.ResponseWriter, status int, code, message string) error {
	w.Header().Set("Cache-Control", "no-store")
	return httpx.JSON(w, status, map[string]string{"error": code, "message": message})
}

// ResolveTile fetches and validates an ing.dasl.masl manifest for rawURI.
func (s *Service) ResolveTile(ctx context.Context, rawURI, expectedCID string) (TileMetadata, error) {
	ref, err := ParseReference(rawURI)
	if err != nil {
		return TileMetadata{}, err
	}
	// Tiles published with stable rkeys (e.g. `atile publish -s`, multi-day advent
	// tiles) update in place while older social posts retain historical strongRef CIDs.
	// Validate any supplied CID syntax, then resolve the latest record at the AT-URI.
	if expectedCID != "" {
		if _, err := ParseCIDv1SHA256(expectedCID); err != nil {
			return TileMetadata{}, ErrInvalidRequest
		}
	}
	cacheKey := strings.ToLower(ref.Repo) + "|" + ref.RKey
	if cached, ok := s.getCachedTile(cacheKey); ok {
		return cached, nil
	}

	result := s.tileFlights.DoChan(cacheKey, func() (any, error) {
		work, cancel := context.WithTimeout(context.WithoutCancel(ctx), fetchTimeout)
		defer cancel()
		select {
		case s.permits <- struct{}{}:
			defer func() { <-s.permits }()
		case <-work.Done():
			return nil, ErrUpstream
		}

		did := ref.Repo
		if !strings.HasPrefix(did, "did:") {
			resolved, err := s.resolveDID(work, did)
			if err != nil || !strings.HasPrefix(resolved, "did:") {
				return nil, ErrTileNotFound
			}
			did = resolved
		}

		record, err := s.getRecord(work, did, ref.RKey, "")
		if err != nil {
			if errors.Is(err, atproto.ErrRepoUnavailable) {
				return nil, ErrTileNotFound
			}
			return nil, ErrUpstream
		}
		if record == nil || record.Value == nil {
			return nil, ErrTileNotFound
		}

		meta, err := ParseManifestRecord(did, ref.RKey, record.CID, record.Value)
		if err != nil {
			return nil, err
		}
		s.putCachedTile(cacheKey, meta)
		return meta, nil
	})

	select {
	case <-ctx.Done():
		return TileMetadata{}, ErrUpstream
	case done := <-result:
		if done.Err != nil {
			return TileMetadata{}, done.Err
		}
		return done.Val.(TileMetadata), nil
	}
}

// ResolveResource fetches a PDS blob for (did, cid) and verifies its SHA-256
// digest matches the CID before returning or caching the bytes.
func (s *Service) ResolveResource(ctx context.Context, did, rawCID string) ([]byte, error) {
	parsedCID, err := ParseCIDv1SHA256(rawCID)
	if err != nil {
		return nil, ErrInvalidRequest
	}
	cacheKey := did + "|" + parsedCID.Canonical
	if data, ok := s.getCachedBlob(cacheKey); ok {
		return data, nil
	}

	result := s.blobFlights.DoChan(cacheKey, func() (any, error) {
		work, cancel := context.WithTimeout(context.WithoutCancel(ctx), fetchTimeout)
		defer cancel()
		select {
		case s.permits <- struct{}{}:
			defer func() { <-s.permits }()
		case <-work.Done():
			return nil, ErrUpstream
		}

		pdsBase, err := s.resolvePDS(work, did)
		if err != nil || pdsBase == "" {
			return nil, ErrTileNotFound
		}
		data, err := s.fetchBlob(work, pdsBase, did, parsedCID.Canonical)
		if err != nil {
			return nil, err
		}
		if int64(len(data)) > MaxResourceSizeBytes {
			return nil, ErrInvalidTile
		}
		if !parsedCID.VerifyBytes(data) {
			s.logger.Warn("web tile resource failed CID verification", "did", did, "cid", parsedCID.Canonical)
			return nil, ErrIntegrityMismatch
		}
		s.putCachedBlob(cacheKey, data)
		return data, nil
	})

	select {
	case <-ctx.Done():
		return nil, ErrUpstream
	case done := <-result:
		if done.Err != nil {
			return nil, done.Err
		}
		return done.Val.([]byte), nil
	}
}

func defaultFetchBlob(ctx context.Context, pdsBase, did, cid string) ([]byte, error) {
	endpoint := strings.TrimRight(pdsBase, "/") + "/xrpc/com.atproto.sync.getBlob?did=" +
		url.QueryEscape(did) + "&cid=" + url.QueryEscape(cid)
	// PDSes may redirect getBlob to signed object storage. Stream validates
	// and pins each hop, while this deadline bounds the entire download.
	ctx, cancel := context.WithTimeout(ctx, fetchTimeout)
	defer cancel()
	resp, err := atproto.PublicMedia.Stream(ctx, endpoint, "")
	if err != nil {
		return nil, ErrUpstream
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusBadRequest {
		return nil, ErrTileNotFound
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("%w: status %d", ErrUpstream, resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, MaxResourceSizeBytes+1))
	if err != nil {
		return nil, ErrUpstream
	}
	if int64(len(body)) > MaxResourceSizeBytes {
		return nil, ErrInvalidTile
	}
	return body, nil
}

func (s *Service) getCachedTile(key string) (TileMetadata, bool) {
	s.tileMu.Lock()
	defer s.tileMu.Unlock()
	entry, ok := s.tileCache[key]
	if !ok || time.Now().After(entry.expires) {
		delete(s.tileCache, key)
		return TileMetadata{}, false
	}
	return entry.meta, true
}

func (s *Service) putCachedTile(key string, meta TileMetadata) {
	s.tileMu.Lock()
	defer s.tileMu.Unlock()
	if len(s.tileCache) >= maxTileCacheItems {
		now := time.Now()
		for k, v := range s.tileCache {
			if now.After(v.expires) {
				delete(s.tileCache, k)
			}
		}
		if len(s.tileCache) >= maxTileCacheItems {
			clear(s.tileCache)
		}
	}
	s.tileCache[key] = cachedTile{meta: meta, expires: time.Now().Add(tileCacheTTL)}
}

func (s *Service) getCachedBlob(key string) ([]byte, bool) {
	s.blobMu.Lock()
	defer s.blobMu.Unlock()
	elem, ok := s.blobCache[key]
	if !ok {
		return nil, false
	}
	s.blobLRU.MoveToFront(elem)
	return elem.Value.(*blobEntry).data, true
}

func (s *Service) putCachedBlob(key string, data []byte) {
	if int64(len(data)) > MaxCachedBlobBytes {
		return
	}
	s.blobMu.Lock()
	defer s.blobMu.Unlock()
	if elem, ok := s.blobCache[key]; ok {
		s.blobLRU.MoveToFront(elem)
		return
	}
	for s.blobCacheLen+int64(len(data)) > MaxBlobCacheBytes {
		oldest := s.blobLRU.Back()
		if oldest == nil {
			break
		}
		entry := oldest.Value.(*blobEntry)
		delete(s.blobCache, entry.key)
		s.blobLRU.Remove(oldest)
		s.blobCacheLen -= int64(len(entry.data))
	}
	elem := s.blobLRU.PushFront(&blobEntry{key: key, data: data})
	s.blobCache[key] = elem
	s.blobCacheLen += int64(len(data))
}
