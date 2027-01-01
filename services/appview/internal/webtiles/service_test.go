package webtiles

import (
	"container/list"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
)

func makeRawCID(data []byte) string {
	sum := sha256.Sum256(data)
	raw := make([]byte, 36)
	raw[0] = 0x01
	raw[1] = 0x55
	raw[2] = 0x12
	raw[3] = 0x20
	copy(raw[4:], sum[:])
	return "b" + base32LowerNoPad.EncodeToString(raw)
}

func TestParseReference(t *testing.T) {
	tests := []struct {
		raw      string
		wantRepo string
		wantRKey string
		wantErr  bool
	}{
		{"at://did:plc:izttpdp3l6vss5crelt5kcux/ing.dasl.masl/3mcjwwoqjqs2v", "did:plc:izttpdp3l6vss5crelt5kcux", "3mcjwwoqjqs2v", false},
		{"at://robin.berjon.com/ing.dasl.masl/bad", "robin.berjon.com", "bad", false},
		{"https://appmosphe.re/@rpg.actor/3n2gvvgkkok2i", "rpg.actor", "3n2gvvgkkok2i", false},
		{"https://appmosphe.re/@did:plc:kwgllf365cwmxbnxitx4pjdj/3n2gvvgkkok2i?foo=bar", "did:plc:kwgllf365cwmxbnxitx4pjdj", "3n2gvvgkkok2i", false},
		{"at://did:plc:abc/app.bsky.feed.post/123", "", "", true},
		{"https://example.com/@rpg.actor/3n2gvvgkkok2i", "", "", true},
		{"http://appmosphe.re/@rpg.actor/3n2gvvgkkok2i", "", "", true},
		{"https://appmosphe.re/rpg.actor/3n2gvvgkkok2i", "", "", true},
		{"https://appmosphe.re/@rpg.actor/..", "", "", true},
	}
	for _, tc := range tests {
		ref, err := ParseReference(tc.raw)
		if tc.wantErr {
			if err == nil {
				t.Errorf("ParseReference(%q) succeeded (%+v), want error", tc.raw, ref)
			}
			continue
		}
		if err != nil || ref.Repo != tc.wantRepo || ref.RKey != tc.wantRKey {
			t.Errorf("ParseReference(%q) = (%+v, %v), want (%s, %s, nil)", tc.raw, ref, err, tc.wantRepo, tc.wantRKey)
		}
	}
}

func TestParseCIDv1SHA256AndVerify(t *testing.T) {
	payload := []byte("<!doctype html><title>Tile</title>")
	cid := makeRawCID(payload)
	parsed, err := ParseCIDv1SHA256(cid)
	if err != nil {
		t.Fatalf("ParseCIDv1SHA256(%q) failed: %v", cid, err)
	}
	if !parsed.VerifyBytes(payload) {
		t.Fatal("VerifyBytes returned false for matching bytes")
	}
	if parsed.VerifyBytes([]byte("tampered")) {
		t.Fatal("VerifyBytes returned true for tampered bytes")
	}
	for _, bad := range []string{"", "QmNotV1", "bzzzz", "b" + base32LowerNoPad.EncodeToString([]byte{1, 2, 3})} {
		if _, err := ParseCIDv1SHA256(bad); err == nil {
			t.Errorf("ParseCIDv1SHA256(%q) succeeded, want error", bad)
		}
	}
}

func TestParseManifestRecordValidation(t *testing.T) {
	htmlBytes := []byte("<h1>Hello</h1>")
	pngBytes := []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}
	htmlCID := makeRawCID(htmlBytes)
	pngCID := makeRawCID(pngBytes)

	valid := map[string]any{
		"$type": "ing.dasl.masl",
		"cid":   makeRawCID([]byte("manifest")),
		"tile": map[string]any{
			"name":             "Hello Tile",
			"description":      "Interactive demo",
			"theme_color":      "#112233",
			"background_color": "rgb(10, 20, 30)",
			"categories":       []any{"game", "Game", "demo"},
			"sizing": map[string]any{
				"width":  float64(480),
				"height": float64(320),
				"fit":    "height",
			},
			"icons":       []any{map[string]any{"src": "/icon.png", "sizes": "64x64"}},
			"screenshots": []any{map[string]any{"src": "/shot.png", "label": "Board"}},
			"resources": map[string]any{
				"/": map[string]any{
					"src":               map[string]any{"$type": "blob", "ref": map[string]any{"$link": htmlCID}, "size": float64(len(htmlBytes))},
					"content-type":      "text/html; charset=utf-8",
					"speculation-rules": "dropped",
					"x-evil":            "dropped",
				},
				"/icon.png": map[string]any{
					"src":          map[string]any{"$type": "blob", "ref": map[string]any{"$link": pngCID}, "size": float64(len(pngBytes))},
					"content-type": "image/png",
				},
				"/shot.png": map[string]any{
					"src":          map[string]any{"$type": "blob", "ref": map[string]any{"$link": pngCID}, "size": float64(len(pngBytes))},
					"content-type": "image/png",
				},
			},
		},
	}

	meta, err := ParseManifestRecord("did:plc:alice", "3m123", "bafyreirecord", valid)
	if err != nil {
		t.Fatalf("ParseManifestRecord failed: %v", err)
	}
	if meta.Name != "Hello Tile" || meta.Icon == nil || meta.Icon.Path != "/icon.png" || meta.Screenshot == nil || meta.Screenshot.Path != "/shot.png" {
		t.Fatalf("unexpected metadata: %+v", meta)
	}
	if len(meta.Categories) != 2 || meta.Sizing == nil || meta.Sizing.Fit != "height" || *meta.Sizing.Width != 480 {
		t.Fatalf("unexpected categories/sizing: %+v", meta)
	}
	if _, leaked := meta.Resources[0].Headers["speculation-rules"]; leaked {
		t.Fatal("speculation-rules header should have been stripped")
	}
	if _, leaked := meta.Resources[0].Headers["x-evil"]; leaked {
		t.Fatal("unknown header should have been stripped")
	}

	// Reject reserved protocol paths.
	reserved := map[string]any{
		"$type": "ing.dasl.masl",
		"tile": map[string]any{
			"name": "Bad",
			"resources": map[string]any{
				"/":                              map[string]any{"src": map[string]any{"ref": map[string]any{"$link": htmlCID}, "size": float64(10)}},
				"/.well-known/web-tiles/link.js": map[string]any{"src": map[string]any{"ref": map[string]any{"$link": htmlCID}, "size": float64(10)}},
			},
		},
	}
	if _, err := ParseManifestRecord("did:plc:alice", "3m123", "", reserved); !errors.Is(err, ErrInvalidTile) {
		t.Fatalf("accepted reserved protocol path: %v", err)
	}

	// Reject missing root path.
	noRoot := map[string]any{
		"$type": "ing.dasl.masl",
		"tile": map[string]any{
			"name": "NoRoot",
			"resources": map[string]any{
				"/app.js": map[string]any{"src": map[string]any{"ref": map[string]any{"$link": htmlCID}, "size": float64(10)}},
			},
		},
	}
	if _, err := ParseManifestRecord("did:plc:alice", "3m123", "", noRoot); !errors.Is(err, ErrInvalidTile) {
		t.Fatalf("accepted tile without root resource: %v", err)
	}
}

func TestHandlersAndIntegrityCheck(t *testing.T) {
	htmlBytes := []byte("<!doctype html><p>Tile</p>")
	htmlCID := makeRawCID(htmlBytes)
	recordFetches := 0
	blobFetches := 0
	corrupt := false

	svc := &Service{
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		resolveDID: func(_ context.Context, repo string) (string, error) {
			if repo == "alice.example" {
				return "did:plc:alice", nil
			}
			return "", ErrTileNotFound
		},
		resolvePDS: func(_ context.Context, did string) (string, error) {
			return "https://pds.example", nil
		},
		getRecord: func(_ context.Context, did, rkey, _ string) (*atproto.RepoRecord, error) {
			recordFetches++
			return &atproto.RepoRecord{
				URI: "at://" + did + "/ing.dasl.masl/" + rkey,
				CID: "bafyreirecord",
				Value: map[string]any{
					"$type": "ing.dasl.masl",
					"tile": map[string]any{
						"name": "Demo",
						"resources": map[string]any{
							"/": map[string]any{
								"src":          map[string]any{"$type": "blob", "ref": map[string]any{"$link": htmlCID}, "size": float64(len(htmlBytes))},
								"content-type": "text/html",
							},
						},
					},
				},
			}, nil
		},
		fetchBlob: func(_ context.Context, _, _, _ string) ([]byte, error) {
			blobFetches++
			if corrupt {
				return []byte("not matching cid"), nil
			}
			return htmlBytes, nil
		},
		permits:   make(chan struct{}, 4),
		tileCache: make(map[string]cachedTile),
		blobCache: make(map[string]*list.Element),
		blobLRU:   list.New(),
	}

	// Unauthenticated request rejected.
	unauth := httptest.NewRecorder()
	_ = svc.handleGetTile(unauth, httptest.NewRequest(http.MethodGet, "/xrpc/app.thesocialwire.tile.getTile?uri=https://appmosphe.re/@alice.example/3m1", nil))
	if unauth.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated status = %d, want 401", unauth.Code)
	}

	authedCtx := reqctx.WithAuth(t.Context(), &reqctx.Auth{DID: "did:plc:viewer"})

	// Authenticated manifest fetch + cache hit.
	for range 2 {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/xrpc/app.thesocialwire.tile.getTile?uri=https://appmosphe.re/@alice.example/3m1", nil).WithContext(authedCtx)
		if err := svc.handleGetTile(rec, req); err != nil {
			t.Fatalf("handleGetTile error: %v", err)
		}
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		var out TileMetadata
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		if out.DID != "did:plc:alice" || out.Name != "Demo" || len(out.Resources) != 1 {
			t.Fatalf("unexpected tile output: %+v", out)
		}
	}
	if recordFetches != 1 {
		t.Fatalf("recordFetches = %d, want 1 (cached)", recordFetches)
	}

	// Authenticated resource fetch + CID verification + cache hit.
	for range 2 {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/xrpc/app.thesocialwire.tile.getTileResource?did=did:plc:alice&cid="+htmlCID, nil).WithContext(authedCtx)
		if err := svc.handleGetTileResource(rec, req); err != nil {
			t.Fatalf("handleGetTileResource error: %v", err)
		}
		if rec.Code != http.StatusOK || string(rec.Body.Bytes()) != string(htmlBytes) {
			t.Fatalf("unexpected resource response: %d %q", rec.Code, rec.Body.String())
		}
		if rec.Header().Get("X-Content-Type-Options") != "nosniff" {
			t.Fatalf("missing nosniff header")
		}
	}
	if blobFetches != 1 {
		t.Fatalf("blobFetches = %d, want 1 (cached)", blobFetches)
	}

	// Tampered blob returns 428 Precondition Required.
	corrupt = true
	otherCID := makeRawCID([]byte("other bytes"))
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/xrpc/app.thesocialwire.tile.getTileResource?did=did:plc:alice&cid="+otherCID, nil).WithContext(authedCtx)
	if err := svc.handleGetTileResource(rec, req); err != nil {
		t.Fatalf("handleGetTileResource error: %v", err)
	}
	if rec.Code != http.StatusPreconditionRequired {
		t.Fatalf("tampered blob status = %d, want 428", rec.Code)
	}
}

func TestResolveTileAcceptsStaleStrongRefCIDForUpdatedTile(t *testing.T) {
	htmlBytes := []byte("<h1>Day 24</h1>")
	htmlCID := makeRawCID(htmlBytes)
	oldCID := makeRawCID([]byte("day 8 record"))
	requestedCID := "sentinel"

	svc := &Service{
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		getRecord: func(_ context.Context, did, rkey, cid string) (*atproto.RepoRecord, error) {
			requestedCID = cid
			return &atproto.RepoRecord{
				URI: "at://" + did + "/ing.dasl.masl/" + rkey,
				CID: makeRawCID([]byte("day 24 record")),
				Value: map[string]any{
					"$type": "ing.dasl.masl",
					"tile": map[string]any{
						"name": "mu advent",
						"resources": map[string]any{
							"/": map[string]any{
								"src":          map[string]any{"$type": "blob", "ref": map[string]any{"$link": htmlCID}, "size": float64(len(htmlBytes))},
								"content-type": "text/html",
							},
						},
					},
				},
			}, nil
		},
		permits:   make(chan struct{}, 2),
		tileCache: make(map[string]cachedTile),
	}

	meta, err := svc.ResolveTile(t.Context(), "at://did:plc:mu/ing.dasl.masl/3n3mp4jg26k2v", oldCID)
	if err != nil {
		t.Fatalf("ResolveTile with stale CID failed: %v", err)
	}
	if requestedCID != "" {
		t.Fatalf("expected unpinned getRecord lookup for updated tile, got cid=%q", requestedCID)
	}
	if meta.Name != "mu advent" {
		t.Fatalf("unexpected tile name: %q", meta.Name)
	}
}

func TestListTilesHandlerAndDirectoryParsing(t *testing.T) {
	fetches := 0
	var lastTarget string
	svc := &Service{
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		fetchIndex: func(_ context.Context, target string) ([]byte, error) {
			fetches++
			lastTarget = target
			return []byte(`{
				"cursor": "next-cursor",
				"tiles": [
					{
						"uri": "at://did:plc:fivmz34azxgjafrk6ogns7k5/ing.dasl.masl/3n3mp4jg26k2v",
						"url": "https://appmosphe.re/@mu.social/3n3mp4jg26k2v",
						"did": "did:plc:fivmz34azxgjafrk6ogns7k5",
						"handle": "mu.social",
						"rkey": "3n3mp4jg26k2v",
						"name": "mu advent",
						"description": "An advent calendar",
						"categories": ["games"],
						"icon": "https://appmosphe.re/img/did:plc:fivmz34azxgjafrk6ogns7k5/icon",
						"screenshots": [{"url": "https://appmosphe.re/img/did:plc:fivmz34azxgjafrk6ogns7k5/shot"}],
						"likeCount": 12,
						"createdAt": "2026-12-24T12:08:27.797Z",
						"author": {"handle": "mu.social", "displayName": "mu", "avatar": "https://cdn.bsky.app/avatar.jpg"}
					}
				]
			}`), nil
		},
		permits:  make(chan struct{}, 2),
		dirCache: make(map[string]cachedDirectory),
	}

	unauth := httptest.NewRecorder()
	_ = svc.handleListTiles(unauth, httptest.NewRequest(http.MethodGet, "/xrpc/app.thesocialwire.tile.listTiles", nil))
	if unauth.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated status = %d, want 401", unauth.Code)
	}

	authedCtx := reqctx.WithAuth(t.Context(), &reqctx.Auth{DID: "did:plc:viewer"})
	for range 2 {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/xrpc/app.thesocialwire.tile.listTiles?limit=12", nil).WithContext(authedCtx)
		if err := svc.handleListTiles(rec, req); err != nil {
			t.Fatalf("handleListTiles error: %v", err)
		}
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		var out TileDirectoryResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		if out.Cursor != "next-cursor" || len(out.Tiles) != 1 || out.Tiles[0].Name != "mu advent" {
			t.Fatalf("unexpected directory output: %+v", out)
		}
	}
	if fetches != 1 {
		t.Fatalf("fetches = %d, want 1 (cached)", fetches)
	}
	if lastTarget != "https://appmosphe.re/api/feed?limit=12" {
		t.Fatalf("unexpected upstream target: %q", lastTarget)
	}
}
