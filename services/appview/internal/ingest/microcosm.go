package ingest

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/repo"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
	"golang.org/x/sync/semaphore"
	"golang.org/x/sync/singleflight"
)

type PublicDiscoveryStore interface {
	InsertContentItemIfAbsent(context.Context, thinstore.IndexedContentItem) (bool, error)
	KnownContentItems(context.Context, []string) (map[string]bool, error)
}

type DiscoveryScope struct {
	Author string
	Keys   []string
}

// Microcosm refreshes known publication scopes with bounded, public, positive-only indexing.
type Microcosm struct {
	client     atproto.HTTPDoer
	store      PublicDiscoveryStore
	queue      *discoveryQueue
	slots      *semaphore.Weighted
	storeSlots *semaphore.Weighted
	checks     singleflight.Group
}

func NewMicrocosm(client atproto.HTTPDoer, store PublicDiscoveryStore, db *sqlitedb.DB) *Microcosm {
	return &Microcosm{
		client: client, store: store, queue: &discoveryQueue{db: db},
		// Match the reader's eight simultaneous publication checks while keeping
		// discovery's database concurrency at four for interactive reader requests.
		slots: semaphore.NewWeighted(8), storeSlots: semaphore.NewWeighted(4),
	}
}

func normalizeDiscoveryScope(scope DiscoveryScope) DiscoveryScope {

	did, err := atproto.NormalizeDID(scope.Author)
	if err != nil || len(did) > 2048 || did == atproto.RSSAuthorDID ||
		(!strings.HasPrefix(did, "did:plc:") && !strings.HasPrefix(did, "did:web:")) {
		return DiscoveryScope{}
	}
	keys := make([]string, 0, min(len(scope.Keys), 8))
	for _, raw := range scope.Keys {
		if key := publicKey(did, raw); key != "" {
			keys = append(keys, key)
		}
	}
	slices.Sort(keys)
	keys = slices.Compact(keys)
	if len(keys) == 0 {
		return DiscoveryScope{}
	}
	return DiscoveryScope{Author: did, Keys: keys[:min(len(keys), 8)]}
}

// Schedule persists a deduplicated refresh request before returning.
func (m *Microcosm) Schedule(ctx context.Context, scope DiscoveryScope) error {
	scope = normalizeDiscoveryScope(scope)
	if scope.Author == "" {
		return nil
	}
	return m.queue.enqueue(ctx, scope, time.Now())
}

func discoveryID(scope DiscoveryScope) string {
	return scope.Author + "\x00" + strings.Join(scope.Keys, "\x00")
}

func publicKey(author, raw string) string {
	if len(raw) > 2048 || strings.ContainsAny(raw, "?#\\ \r\n\t") {
		return ""
	}
	if uri, ok := atproto.ParseRecordURI(raw); ok {
		if uri.Repo == author && uri.Collection == "site.standard.publication" && repo.ValidRecordPath(uri.Collection+"/"+uri.RKey) && !strings.Contains(raw, "%") {
			return raw
		}
		return ""
	}
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Scheme != "https" || parsed.Hostname() == "" || parsed.User != nil {
		return ""
	}
	normalized, ok := thinstore.NormalizePublicationSiteURL(raw)
	if ok {
		return normalized
	}
	return ""
}

// DiscoveryRunResult summarizes one bounded durable queue attempt.
type DiscoveryRunResult struct {
	Claimed bool `json:"claimed"`
	Indexed int  `json:"indexed"`
	Retried bool `json:"retried"`
}

// RunOnce claims at most one scope. Discovery is positive-only and idempotent;
// an expired worker cannot acknowledge or reschedule another worker's claim.
func (m *Microcosm) RunOnce(ctx context.Context) (DiscoveryRunResult, error) {
	var result DiscoveryRunResult
	claim, err := m.queue.claim(ctx, time.Now())
	if err != nil || claim == nil {
		return result, err
	}
	result.Claimed = true
	result.Indexed, err = m.Check(ctx, claim.scope)
	// Preserve the queue outcome even if the HTTP caller disconnected. This
	// bounded cleanup cannot extend the claim's lease.
	finishCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer cancel()
	retried, finishErr := m.queue.finish(finishCtx, *claim, err != nil, time.Now())
	result.Retried = retried
	return result, errors.Join(err, finishErr)
}

// Run is the Railway compatibility runner; one-shot callers use RunOnce.
func (m *Microcosm) Run(ctx context.Context, onError func(error)) {
	for ctx.Err() == nil {
		result, err := m.RunOnce(ctx)
		if err != nil && ctx.Err() == nil && onError != nil {
			onError(err)
		}
		if result.Claimed && err == nil {
			continue
		}
		timer := time.NewTimer(time.Second)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-timer.C:
		}
	}
}

type backlink struct {
	DID        string `json:"did"`
	Collection string `json:"collection"`
	RKey       string `json:"rkey"`
}

// Check waits for an on-demand refresh of a known publication.
func (m *Microcosm) Check(ctx context.Context, scope DiscoveryScope) (int, error) {
	scope = normalizeDiscoveryScope(scope)
	if scope.Author == "" {
		return 0, nil
	}
	flight := m.checks.DoChan(discoveryID(scope), func() (any, error) {
		// Other refreshes and durable jobs share these slots. Wait for a turn
		// without consuming the active request's own 12-second fetch budget.
		wait, stop := context.WithTimeout(ctx, 12*time.Second)
		err := m.slots.Acquire(wait, 1)
		stop()
		if err != nil {
			return 0, err
		}
		defer m.slots.Release(1)
		ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
		defer cancel()
		return m.discover(ctx, scope)
	})
	select {
	case result := <-flight:
		count, _ := result.Val.(int)
		return count, result.Err
	case <-ctx.Done():
		return 0, ctx.Err()
	}
}

func (m *Microcosm) discover(ctx context.Context, scope DiscoveryScope) (int, error) {
	indexed := 0
	const pageSize, maxPages, maxRecords, maxRequests = 25, 2, 50, 8
	seen := make(map[string]bool)
	requests := 0
	for _, target := range scope.Keys {
		for _, collection := range documentCollections {
			cursors := map[string]bool{}
			query := url.Values{
				"subject": {target}, "source": {collection + ":site"}, "did": {scope.Author},
				"limit": {"25"}, "reverse": {"false"},
			}
			for range maxPages {
				if requests >= maxRequests || len(seen) >= maxRecords {
					return indexed, nil
				}
				requests++
				var page struct {
					Records []backlink `json:"records"`
					Cursor  string     `json:"cursor"`
				}
				err := m.fetch(ctx, "https://constellation.microcosm.blue/xrpc/blue.microcosm.links.getBacklinks", query, &page)
				if err != nil {
					return indexed, err
				}
				if page.Records == nil || len(page.Records) > pageSize {
					return indexed, errDiscoveryInvalid
				}
				count, err := m.indexBacklinks(ctx, scope, collection, page.Records, seen, maxRecords)
				indexed += count
				if err != nil || len(seen) >= maxRecords {
					return indexed, err
				}
				if page.Cursor == "" {
					break
				}
				if len(page.Cursor) > 2048 || cursors[page.Cursor] {
					return indexed, errDiscoveryInvalid
				}
				cursors[page.Cursor] = true
				query.Set("cursor", page.Cursor)
			}
		}
	}
	return indexed, nil
}

// Deduplicate before the database lookup. Keep provider order for new records
// so a failed hydration still reports the number successfully indexed.
func (m *Microcosm) indexBacklinks(ctx context.Context, scope DiscoveryScope, collection string, records []backlink, seen map[string]bool, limit int) (int, error) {
	uris := make([]string, 0, len(records))
	unique := records[:0]
	for _, link := range records {
		if len(seen) >= limit {
			break
		}
		if link.DID != scope.Author || link.Collection != collection || !repo.ValidRecordPath(collection+"/"+link.RKey) {
			return 0, errDiscoveryInvalid
		}
		uri := atproto.BuildRecordURI(link.DID, collection, link.RKey)
		if seen[uri] {
			continue
		}
		seen[uri] = true
		uris = append(uris, uri)
		unique = append(unique, link)
	}
	if len(uris) == 0 {
		return 0, nil
	}
	known, err := m.knownContentItems(ctx, uris)
	if err != nil {
		return 0, err
	}
	indexed := 0
	for i, uri := range uris {
		if known[uri] {
			continue
		}
		inserted, err := m.hydrate(ctx, scope, unique[i], uri)
		if err != nil {
			return indexed, err
		}
		if inserted {
			indexed++
		}
	}
	return indexed, nil
}

// Check a whole backlink page in one round trip. Never hold a database
// slot while waiting for the public record provider.
func (m *Microcosm) knownContentItems(ctx context.Context, uris []string) (map[string]bool, error) {
	if err := m.storeSlots.Acquire(ctx, 1); err != nil {
		return nil, err
	}
	defer m.storeSlots.Release(1)
	return m.store.KnownContentItems(ctx, uris)
}

func (m *Microcosm) hydrate(ctx context.Context, scope DiscoveryScope, link backlink, uri string) (bool, error) {
	query := url.Values{"repo": {link.DID}, "collection": {link.Collection}, "rkey": {link.RKey}}
	var record struct {
		URI   string          `json:"uri"`
		CID   string          `json:"cid"`
		Value json.RawMessage `json:"value"`
	}
	err := m.fetch(ctx, "https://slingshot.microcosm.blue/xrpc/com.atproto.repo.getRecord", query, &record)
	if errors.Is(err, errDiscoveryUnavailable) && ctx.Err() == nil {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	var value map[string]any
	if record.URI != uri || repo.VerifyPublicRecordCID(record.Value, record.CID) != nil ||
		json.Unmarshal(record.Value, &value) != nil || value["$type"] != link.Collection {
		return false, errDiscoveryInvalid
	}
	content := documentContent(uri, record.CID, link.DID, link.Collection, value, time.Now().UTC())
	if content.PublicationSite == nil || !slices.Contains(scope.Keys, publicKey(link.DID, *content.PublicationSite)) {
		return false, errDiscoveryInvalid
	}
	if err := m.storeSlots.Acquire(ctx, 1); err != nil {
		return false, err
	}
	defer m.storeSlots.Release(1)
	return m.store.InsertContentItemIfAbsent(ctx, content)
}

var errDiscoveryInvalid = errors.New("invalid public discovery response")
var errDiscoveryUnavailable = errors.New("public discovery provider unavailable")

func (m *Microcosm) fetch(ctx context.Context, endpoint string, query url.Values, result any) error {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint+"?"+query.Encode(), nil)
	if err != nil {
		return err
	}
	request.Header.Set("Accept", "application/json")
	request.Header.Set("User-Agent", "TheSocialWire/1 (+https://thesocialwire.app)")
	response, err := m.client.Do(request)
	if err != nil {
		return fmt.Errorf("%w: %v", errDiscoveryUnavailable, err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return errDiscoveryUnavailable
	}
	const limit = 2 << 20
	body, err := io.ReadAll(io.LimitReader(response.Body, limit+1))
	if err != nil || len(body) > limit || json.Unmarshal(body, result) != nil {
		return errDiscoveryInvalid
	}
	return nil
}
