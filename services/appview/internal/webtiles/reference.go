// Package webtiles resolves, validates, and serves content-addressed DASL Web
// Tiles (ing.dasl.masl) through authenticated AppView XRPC endpoints.
package webtiles

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base32"
	"errors"
	"mime"
	"net/url"
	"path"
	"strings"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
)

const (
	// CollectionNSID is the canonical upstream DASL Web Tiles lexicon.
	CollectionNSID = "ing.dasl.masl"

	MaxResourceCount      = 256
	MaxResourceSizeBytes  = 10 << 20 // 10 MiB per resource blob
	MaxTileTotalSizeBytes = 25 << 20 // 25 MiB across all resources in a tile
	MaxCachedBlobBytes    = 2 << 20  // 2 MiB max single cached blob in memory
	MaxBlobCacheBytes     = 32 << 20 // 32 MiB bounded in-memory blob cache
)

var (
	ErrInvalidRequest    = errors.New("invalid web tile request")
	ErrTileNotFound      = errors.New("web tile not found")
	ErrInvalidTile       = errors.New("invalid web tile manifest")
	ErrIntegrityMismatch = errors.New("web tile resource failed CID verification")
	ErrUpstream          = errors.New("web tile upstream unavailable")
)

// Reference identifies an ing.dasl.masl record on an AT Protocol repository.
type Reference struct {
	Repo string
	RKey string
}

// ParseReference normalizes a tile AT-URI or appmosphe.re tile URL into a
// validated ing.dasl.masl reference.
func ParseReference(raw string) (Reference, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || len(trimmed) > 2048 {
		return Reference{}, ErrInvalidRequest
	}
	if strings.HasPrefix(trimmed, "at://") {
		at, ok := atproto.ParseRecordURI(trimmed)
		if !ok || at.Collection != CollectionNSID || !validRepoToken(at.Repo) || !validRKey(at.RKey) {
			return Reference{}, ErrInvalidRequest
		}
		return Reference{Repo: at.Repo, RKey: at.RKey}, nil
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed.Scheme != "https" || parsed.User != nil {
		return Reference{}, ErrInvalidRequest
	}
	host := strings.ToLower(parsed.Hostname())
	if host != "appmosphe.re" && host != "www.appmosphe.re" {
		return Reference{}, ErrInvalidRequest
	}
	segments := strings.Split(strings.Trim(parsed.Path, "/"), "/")
	if len(segments) != 2 || !strings.HasPrefix(segments[0], "@") {
		return Reference{}, ErrInvalidRequest
	}
	repo := strings.TrimPrefix(segments[0], "@")
	rkey := segments[1]
	if !validRepoToken(repo) || !validRKey(rkey) {
		return Reference{}, ErrInvalidRequest
	}
	return Reference{Repo: repo, RKey: rkey}, nil
}

func validRepoToken(repo string) bool {
	if repo == "" || len(repo) > 256 || strings.ContainsAny(repo, " \t\r\n/?#@") {
		return false
	}
	return strings.HasPrefix(repo, "did:") || strings.Contains(repo, ".")
}

func validRKey(rkey string) bool {
	if rkey == "" || len(rkey) > 512 || rkey == "." || rkey == ".." {
		return false
	}
	for i := 0; i < len(rkey); i++ {
		c := rkey[i]
		ok := (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') ||
			c == '.' || c == '-' || c == '_' || c == '~' || c == ':'
		if !ok {
			return false
		}
	}
	return true
}

var base32LowerNoPad = base32.NewEncoding("abcdefghijklmnopqrstuvwxyz234567").WithPadding(base32.NoPadding)

// ParsedCID holds a validated DASL CIDv1 (raw 0x55 or DRISL dag-cbor 0x71)
// using SHA-256.
type ParsedCID struct {
	Canonical string
	Codec     byte
	Digest    [sha256.Size]byte
}

// ParseCIDv1SHA256 validates a DASL CIDv1 string (multibase 'b', version 1,
// raw 0x55 or dag-cbor 0x71, sha2-256 0x12 len 0x20).
func ParseCIDv1SHA256(raw string) (ParsedCID, error) {
	trimmed := strings.TrimSpace(raw)
	if len(trimmed) < 10 || len(trimmed) > 128 || trimmed[0] != 'b' {
		return ParsedCID{}, ErrInvalidRequest
	}
	decoded, err := base32LowerNoPad.DecodeString(trimmed[1:])
	if err != nil || len(decoded) != 36 {
		return ParsedCID{}, ErrInvalidRequest
	}
	if decoded[0] != 0x01 || (decoded[1] != 0x55 && decoded[1] != 0x71) || decoded[2] != 0x12 || decoded[3] != 0x20 {
		return ParsedCID{}, ErrInvalidRequest
	}
	var parsed ParsedCID
	parsed.Canonical = trimmed
	parsed.Codec = decoded[1]
	copy(parsed.Digest[:], decoded[4:36])
	return parsed, nil
}

// VerifyBytes checks that data hashes to the SHA-256 digest encoded in c.
func (c ParsedCID) VerifyBytes(data []byte) bool {
	sum := sha256.Sum256(data)
	return subtle.ConstantTimeCompare(sum[:], c.Digest[:]) == 1
}

// ValidateResourcePath ensures a tile manifest resource path is absolute, clean,
// and outside the reserved /.well-known/web-tiles/ protocol namespace.
func ValidateResourcePath(raw string) bool {
	if raw == "" || len(raw) > 1024 || raw[0] != '/' {
		return false
	}
	if strings.ContainsAny(raw, "\x00\r\n?#\\") {
		return false
	}
	if strings.HasPrefix(strings.ToLower(raw), "/.well-known/web-tiles/") || strings.EqualFold(raw, "/.well-known/web-tiles") {
		return false
	}
	for _, seg := range strings.Split(raw, "/") {
		if seg == ".." || seg == "." {
			return false
		}
	}
	return true
}

// allowedResourceHeaders lists HTTP headers permitted by the DASL Web Tiles
// specification (speculation-rules and unknown headers are dropped).
var allowedResourceHeaders = map[string]bool{
	"content-type":            true,
	"content-disposition":     true,
	"content-language":        true,
	"content-security-policy": true,
	"link":                    true,
	"permissions-policy":      true,
	"referrer-policy":         true,
	"sourcemap":               true,
	"supports-loading-mode":   true,
	"x-content-type-options":  true,
}

func sanitizeHeaderValue(raw string) (string, bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || len(trimmed) > 4096 {
		return "", false
	}
	for i := 0; i < len(trimmed); i++ {
		c := trimmed[i]
		if c < 0x20 && c != '\t' || c == 0x7f {
			return "", false
		}
	}
	return trimmed, true
}

func inferContentType(resourcePath string) string {
	if resourcePath == "/" {
		return "text/html; charset=utf-8"
	}
	ext := strings.ToLower(path.Ext(resourcePath))
	switch ext {
	case ".html", ".htm":
		return "text/html; charset=utf-8"
	case ".js", ".mjs":
		return "text/javascript; charset=utf-8"
	case ".css":
		return "text/css; charset=utf-8"
	case ".json":
		return "application/json; charset=utf-8"
	case ".svg":
		return "image/svg+xml"
	case ".png":
		return "image/png"
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".webp":
		return "image/webp"
	case ".gif":
		return "image/gif"
	case ".avif":
		return "image/avif"
	case ".wasm":
		return "application/wasm"
	case ".woff2":
		return "font/woff2"
	case ".woff":
		return "font/woff"
	}
	if guessed := mime.TypeByExtension(ext); guessed != "" {
		return guessed
	}
	return "application/octet-stream"
}

func isPreviewImageType(contentType string) bool {
	mediaType, _, err := mime.ParseMediaType(contentType)
	if err != nil {
		return false
	}
	switch strings.ToLower(mediaType) {
	case "image/png", "image/jpeg", "image/webp", "image/gif", "image/avif", "image/svg+xml":
		return true
	default:
		return false
	}
}
