// Package personalspace reads a viewer's private personal Space with a short-lived,
// request-scoped credential. It never stores delegation tokens or private keys.
package personalspace

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
)

const SpaceType = "app.thesocialwire.personal"
const SkyreaderSubscriptions = "app.skyreader.space.subscriptions"
const SkyreaderDelegationHeader = "X-ATProto-Skyreader-Space-Delegation"
const signatureParams = `("authorization" "atproto-space-audience");tag="atproto-space-credential"`

// Twenty-five maximum-sized 64 KiB records plus envelopes fit below the
// response cap. Asking for 100 could reject a valid dense journal page.
const recordsPerPage = 25
const maximumPageBytes = 2 * 1024 * 1024
const maximumReadBytes = 32 * 1024 * 1024

var errPageTooLarge = errors.New("personal Space response too large")

var validKey = regexp.MustCompile(`^[A-Za-z0-9._~:-]{1,512}$`)
var validDID = regexp.MustCompile(`^did:[a-z0-9]+:[A-Za-z0-9._:%-]+$`)

// RequestError exposes only an HTTP status and bounded protocol error code.
// Upstream response bodies and credentials never appear in diagnostics.
type RequestError struct {
	Status int
	Code   string
}

func (e *RequestError) Error() string {
	return fmt.Sprintf("personal Space request failed (%d, %s)", e.Status, e.Code)
}

// Reader is request-scoped and must not be shared between users or requests.
// Lists use the protocol's authenticated TLS representation; journal callers
// additionally verify CIDs. No repository signature or MAC proof is claimed.
type Reader struct {
	mu                  sync.Mutex
	viewer, space, base string
	credential          string
	key                 *ecdsa.PrivateKey
	expires             time.Time
	doer                atproto.HTTPDoer
	bytes               int
	listedRepository    bool
	smallPages          map[string]bool
	records             map[string]readstate.FetchedRecord
}

// NewReader resolves the viewer's PDS, pins a reusable connection to a validated public address,
// and exchanges a viewer-granted delegation token for an ephemeral credential.
func NewReader(ctx context.Context, resolver *atproto.Resolver, viewer, delegationToken string) (*Reader, error) {
	return readerForType(ctx, resolver, viewer, delegationToken, SpaceType)
}

func NewSkyreaderReader(ctx context.Context, resolver *atproto.Resolver, viewer, token string) (*Reader, error) {
	return readerForType(ctx, resolver, viewer, token, SkyreaderSubscriptions)
}

func readerForType(ctx context.Context, resolver *atproto.Resolver, viewer, delegationToken, spaceType string) (*Reader, error) {
	if resolver == nil || !validDID.MatchString(viewer) {
		return nil, errors.New("invalid personal Space viewer")
	}
	base, err := resolver.ResolvePDSBaseStrict(ctx, viewer, atproto.EndpointPublicHTTPS)
	if err != nil {
		return nil, err
	}
	if base == "" {
		return nil, errors.New("personal Space PDS unavailable")
	}
	// The destination and dial address stay fixed for this reader. Reuse its TLS
	// connection across pages, and release it when this request ends. The HTTP
	// client never follows redirects and verifies TLS against the original host.
	address, err := atproto.RepositoryDNS.ValidatedAddress(ctx, base, time.Now().Add(15*time.Second))
	if err != nil {
		return nil, err
	}
	client := atproto.NewPinnedHTTPClient(address, 5*time.Second, 15*time.Second)
	stop := context.AfterFunc(ctx, client.CloseIdleConnections)
	reader, err := newTypedReader(ctx, viewer, delegationToken, base, spaceType, client)
	if err != nil {
		stop()
		client.CloseIdleConnections()
	}
	return reader, err
}

func newReader(ctx context.Context, viewer, token, base string, doer atproto.HTTPDoer) (*Reader, error) {
	return newTypedReader(ctx, viewer, token, base, SpaceType, doer)
}

func newTypedReader(ctx context.Context, viewer, token, base, spaceType string, doer atproto.HTTPDoer) (*Reader, error) {
	if !validDID.MatchString(viewer) || len(token) == 0 || len(token) > 32768 || strings.ContainsAny(token, " \r\n\t") {
		return nil, errors.New("invalid Space delegation token")
	}
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	r := &Reader{viewer: viewer, space: "at:space/" + viewer + "/" + spaceType + "/self", base: base, key: key, doer: doer, smallPages: make(map[string]bool), records: make(map[string]readstate.FetchedRecord)}
	body, err := json.Marshal(map[string]string{"space": r.space, "credentialKey": didKey(&key.PublicKey), "delegationToken": token})
	if err != nil {
		return nil, err
	}
	data, err := r.request(ctx, "com.atproto.space.authorizeSpaceSync", nil, body, false)
	if err != nil {
		return nil, err
	}
	var result struct {
		Credential string `json:"credential"`
	}
	if json.Unmarshal(data, &result) != nil {
		return nil, errors.New("invalid personal Space authorization response")
	}
	expires, err := validateCredential(result.Credential, r.space, viewer, didKey(&key.PublicKey), time.Now())
	if err != nil {
		return nil, err
	}
	r.credential = result.Credential
	r.expires = expires
	return r, nil
}

// SpaceURI returns the precise private scope, without rewriting it to a public URI.
func (r *Reader) SpaceURI() string { return r.space }

func (r *Reader) request(ctx context.Context, method string, query url.Values, body []byte, authenticated bool) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	endpoint := r.base + "/xrpc/" + method
	if len(query) > 0 {
		endpoint += "?" + query.Encode()
	}
	verb := http.MethodGet
	if body != nil {
		verb = http.MethodPost
	}
	req, err := http.NewRequestWithContext(ctx, verb, endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if authenticated {
		if time.Now().After(r.expires) {
			return nil, errors.New("personal Space credential expired")
		}
		headers, err := credentialHeaders(r.credential, r.viewer, r.key)
		if err != nil {
			return nil, err
		}
		req.Header = headers
	}
	res, err := r.doer.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if os.IsTimeout(err) {
			return nil, context.DeadlineExceeded
		}
		return nil, errors.New("personal Space transport unavailable")
	}
	defer res.Body.Close()
	if res.StatusCode >= 300 && res.StatusCode < 400 {
		return nil, errors.New("personal Space redirect rejected")
	}
	limit := int64(maximumPageBytes)
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		limit = 16384
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, errors.New("personal Space response unavailable")
	}
	r.mu.Lock()
	r.bytes += len(data)
	overBudget := r.bytes > maximumReadBytes
	r.mu.Unlock()
	if overBudget {
		return nil, errors.New("personal Space read limit exceeded")
	}
	if int64(len(data)) > limit {
		if res.StatusCode < 200 || res.StatusCode >= 300 {
			return nil, errors.New("personal Space error response too large")
		}
		return nil, errPageTooLarge
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		var failure struct {
			Error string `json:"error"`
		}
		_ = json.Unmarshal(data, &failure)
		code := "UpstreamError"
		if len(failure.Error) < 80 && validKey.MatchString(failure.Error) {
			code = failure.Error
		}
		return nil, &RequestError{Status: res.StatusCode, Code: code}
	}
	if !json.Valid(data) {
		return nil, errors.New("invalid personal Space JSON")
	}
	return data, nil
}

func (r *Reader) ListRecords(ctx context.Context, collection, cursor string) (readstate.SpaceJournalPage, error) {
	if _, ok := atproto.ParseNSID(collection); !ok || len(cursor) > 4096 {
		return readstate.SpaceJournalPage{}, errors.New("invalid personal Space collection or cursor")
	}
	limit := recordsPerPage
	// The two legacy collections contain compact read markers. Keep dense
	// journal pages small and retain the same byte cap for every collection.
	if collection == "app.thesocialwire.entryReadState" || collection == "com.thesocialwire.entryReadState" {
		r.mu.Lock()
		small := r.smallPages[collection]
		r.mu.Unlock()
		if !small {
			limit = 100
		}
	}
	query := url.Values{"space": {r.space}, "repo": {r.viewer}, "collection": {collection}, "limit": {strconv.Itoa(limit)}}
	if cursor != "" {
		query.Set("cursor", cursor)
	}
	data, err := r.request(ctx, "com.atproto.space.listRecords", query, nil, true)
	if limit > recordsPerPage && errors.Is(err, errPageTooLarge) {
		r.mu.Lock()
		r.smallPages[collection] = true
		r.mu.Unlock()
		limit = recordsPerPage
		query.Set("limit", strconv.Itoa(limit))
		data, err = r.request(ctx, "com.atproto.space.listRecords", query, nil, true)
	}
	if err != nil {
		var failure *RequestError
		if cursor == "" && errors.As(err, &failure) && (failure.Code == "RepoNotFound" || failure.Code == "SpaceNotFound" || failure.Code == "SpaceDeleted") {
			return readstate.SpaceJournalPage{}, nil
		}
		return readstate.SpaceJournalPage{}, err
	}
	var body struct {
		Records *[]struct {
			Collection string          `json:"collection"`
			Key        string          `json:"rkey"`
			CID        string          `json:"cid"`
			Value      json.RawMessage `json:"value"`
		} `json:"records"`
		Cursor string `json:"cursor"`
	}
	if json.Unmarshal(data, &body) != nil || body.Records == nil || len(*body.Records) > limit || len(body.Cursor) > 4096 {
		return readstate.SpaceJournalPage{}, errors.New("invalid personal Space records page")
	}
	r.mu.Lock()
	r.listedRepository = true
	r.mu.Unlock()
	page := readstate.SpaceJournalPage{Cursor: body.Cursor}
	for _, item := range *body.Records {
		if item.Collection != collection || !validKey.MatchString(item.Key) || item.Key == "." || item.Key == ".." || item.CID == "" || len(item.CID) > 256 || len(item.Value) == 0 {
			return readstate.SpaceJournalPage{}, errors.New("invalid personal Space record")
		}
		var typed struct {
			Type string `json:"$type"`
		}
		if json.Unmarshal(item.Value, &typed) != nil || typed.Type != collection {
			return readstate.SpaceJournalPage{}, errors.New("invalid personal Space record type")
		}
		value := readstate.FetchedRecord{URI: r.space + "/" + r.viewer + "/" + collection + "/" + item.Key, CID: item.CID, JSON: append([]byte(nil), item.Value...)}
		page.Records = append(page.Records, value)
		r.mu.Lock()
		r.records[collection+"/"+item.Key] = value
		r.mu.Unlock()
	}
	return page, nil
}

// ListedRepository distinguishes a real empty repository from the legacy
// first-page RepoNotFound response that also produces an empty page.
func (r *Reader) ListedRepository() bool { r.mu.Lock(); defer r.mu.Unlock(); return r.listedRepository }

// GetRecord scans authenticated list pages, because direct getRecord requires
// KEM MAC verification. It never substitutes an unchecked direct record read.
func (r *Reader) GetRecord(ctx context.Context, collection, key string) (*readstate.FetchedRecord, error) {
	if !validKey.MatchString(key) || key == "." || key == ".." {
		return nil, errors.New("invalid personal Space record key")
	}
	r.mu.Lock()
	found, ok := r.records[collection+"/"+key]
	r.mu.Unlock()
	if ok {
		return &found, nil
	}
	cursor := ""
	seen := map[string]bool{}
	for count := 0; count < 4096; {
		page, err := r.ListRecords(ctx, collection, cursor)
		if err != nil {
			return nil, err
		}
		count += len(page.Records)
		for _, item := range page.Records {
			if item.URI == r.space+"/"+r.viewer+"/"+collection+"/"+key {
				return &item, nil
			}
		}
		if page.Cursor == "" {
			return nil, nil
		}
		if seen[page.Cursor] || len(page.Records) == 0 {
			return nil, errors.New("incomplete personal Space listing")
		}
		seen[page.Cursor] = true
		cursor = page.Cursor
	}
	return nil, errors.New("personal Space record limit exceeded")
}

func credentialHeaders(token, audience string, key *ecdsa.PrivateKey) (http.Header, error) {
	authorization := "Atproto-Space-Credential " + token
	base := `"authorization": ` + authorization + "\n" + `"atproto-space-audience": ` + audience + "\n" + `"@signature-params": ` + signatureParams
	digest := sha256.Sum256([]byte(base))
	rr, ss, err := ecdsa.Sign(rand.Reader, key, digest[:])
	if err != nil {
		return nil, err
	}
	half := new(big.Int).Rsh(new(big.Int).Set(key.Curve.Params().N), 1)
	if ss.Cmp(half) > 0 {
		ss.Sub(key.Curve.Params().N, ss)
	}
	signature := make([]byte, 64)
	rr.FillBytes(signature[:32])
	ss.FillBytes(signature[32:])
	return http.Header{"Authorization": {authorization}, "Atproto-Space-Audience": {audience}, "Signature-Input": {"sig=" + signatureParams}, "Signature": {"sig=:" + base64.StdEncoding.EncodeToString(signature) + ":"}, "Accept": {"application/json"}}, nil
}
func didKey(key *ecdsa.PublicKey) string {
	encoded := append([]byte{0x80, 0x24}, elliptic.MarshalCompressed(key.Curve, key.X, key.Y)...)
	const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
	n := new(big.Int).SetBytes(encoded)
	base := big.NewInt(58)
	zero := big.NewInt(0)
	mod := new(big.Int)
	var result []byte
	for n.Cmp(zero) > 0 {
		n.QuoRem(n, base, mod)
		result = append(result, alphabet[mod.Int64()])
	}
	for _, b := range encoded {
		if b != 0 {
			break
		}
		result = append(result, '1')
	}
	for i, j := 0, len(result)-1; i < j; i, j = i+1, j-1 {
		result[i], result[j] = result[j], result[i]
	}
	return "did:key:z" + string(result)
}
func validateCredential(token, space, viewer, key string, now time.Time) (time.Time, error) {
	if len(token) == 0 || len(token) > 32768 || strings.ContainsAny(token, " \r\n\t") {
		return time.Time{}, errors.New("invalid personal Space credential")
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return time.Time{}, errors.New("invalid personal Space credential")
	}
	header, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return time.Time{}, errors.New("invalid personal Space credential")
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return time.Time{}, errors.New("invalid personal Space credential")
	}
	var h struct {
		Type      string `json:"typ"`
		Algorithm string `json:"alg"`
		Key       string `json:"kid"`
	}
	var p struct {
		Issuer  string `json:"iss"`
		Subject string `json:"sub"`
		Issued  int64  `json:"iat"`
		Expires int64  `json:"exp"`
		ID      string `json:"jti"`
		CNF     struct {
			Key string `json:"kid"`
		} `json:"cnf"`
	}
	if json.Unmarshal(header, &h) != nil || json.Unmarshal(payload, &p) != nil || h.Type != "atproto-space-credential+jwt" || (h.Algorithm != "ES256" && h.Algorithm != "ES256K") || h.Key != "#atproto" || p.Issuer != viewer || p.Subject != space || p.CNF.Key != key || p.Issued > now.Unix()+5 || p.Expires <= now.Unix() || p.Expires-p.Issued > 3600 || p.Expires <= p.Issued || p.ID == "" {
		return time.Time{}, errors.New("invalid or misbound personal Space credential")
	}
	// As in the official SDK, the credential is delivered by the resolved authority
	// over pinned HTTPS. The reader parses binding claims; it is not a JWT verifier.
	return time.Unix(p.Expires, 0), nil
}
