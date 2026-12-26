package atproto

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"
)

// CanForceRefreshPDS reports whether a strict fresh PLC lookup for repoDID
// would bypass the cache under minAge.
func (r *Resolver) CanForceRefreshPDS(repoDID string, minAge time.Duration) bool {
	if !strings.HasPrefix(repoDID, "did:") {
		return false
	}
	return r.cache.NeedsRefresh(repoDID, minAge)
}

// ResolvePDSBaseStrict is ThinAppViewPdsResolution.resolvePdsBase: endpoints
// (cached or fresh) must pass ValidatedPDSBase under policy or the call fails
// with ErrUnsafeServiceEndpoint; 429/5xx fail with *PLCUnavailableError and
// are not cached; other non-200 statuses negative-cache and return "".
// An unparseable document returns "" without caching.
func (r *Resolver) ResolvePDSBaseStrict(ctx context.Context, repoDID string, policy EndpointPolicy) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if !strings.HasPrefix(repoDID, "did:") {
		return "", nil
	}
	hit, endpoint, lease, err := r.consultCache(ctx, repoDID)
	if err != nil {
		return "", err
	}
	if hit {
		return validateStrictCachedEndpoint(endpoint, policy)
	}
	if lease != nil {
		defer r.cache.ReleaseLease(*lease)
	}
	return r.fetchAndStoreStrict(ctx, repoDID, policy)
}

// ResolvePDSBaseStrictFresh bypasses the 30-minute fresh cache window when the
// cached entry for repoDID is at least minAge old (e.g. after a PDS migration),
// while preserving lease deduplication and strict endpoint validation.
func (r *Resolver) ResolvePDSBaseStrictFresh(ctx context.Context, repoDID string, policy EndpointPolicy, minAge time.Duration) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if !strings.HasPrefix(repoDID, "did:") {
		return "", nil
	}
	if !r.cache.NeedsRefresh(repoDID, minAge) {
		return r.ResolvePDSBaseStrict(ctx, repoDID, policy)
	}
	before, hadBefore := r.cache.StoredAt(repoDID)
	if held, ok := r.cache.AcquireLease(repoDID, resolutionLease); ok {
		defer r.cache.ReleaseLease(held)
		if after, ok := r.cache.StoredAt(repoDID); ok && (!hadBefore || !after.Equal(before)) && !r.cache.NeedsRefresh(repoDID, minAge) {
			return r.ResolvePDSBaseStrict(ctx, repoDID, policy)
		}
		return r.fetchAndStoreStrict(ctx, repoDID, policy)
	}
	for range 5 {
		timer := time.NewTimer(50 * time.Millisecond)
		select {
		case <-ctx.Done():
			timer.Stop()
			return "", ctx.Err()
		case <-timer.C:
		}
		if after, ok := r.cache.StoredAt(repoDID); ok && (!hadBefore || !after.Equal(before)) {
			return r.ResolvePDSBaseStrict(ctx, repoDID, policy)
		}
	}
	return r.fetchAndStoreStrict(ctx, repoDID, policy)
}

func validateStrictCachedEndpoint(endpoint string, policy EndpointPolicy) (string, error) {
	if endpoint == "" {
		return "", nil
	}
	validated, ok := ValidatedPDSBase(endpoint, policy)
	if !ok {
		return "", ErrUnsafeServiceEndpoint
	}
	return validated, nil
}

func (r *Resolver) fetchAndStoreStrict(ctx context.Context, repoDID string, policy EndpointPolicy) (string, error) {
	response, err := r.fetchPLC(ctx, repoDID)
	if err != nil {
		return "", err
	}
	if response.StatusCode == http.StatusTooManyRequests || response.StatusCode >= 500 {
		if err := DrainAndClose(ctx, response.Body, MaximumDiscardBytes); err != nil {
			return "", err
		}
		return "", &PLCUnavailableError{Status: response.StatusCode}
	}
	if response.StatusCode != http.StatusOK {
		if err := DrainAndClose(ctx, response.Body, MaximumDiscardBytes); err != nil {
			return "", err
		}
		r.cache.StoreUnresolved(repoDID)
		return "", nil
	}
	body, err := readBounded(response.Body, plcBodyLimit)
	response.Body.Close()
	if err != nil {
		return "", err
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	var doc map[string]any
	if json.Unmarshal(body, &doc) != nil {
		return "", nil
	}
	services, ok := serviceList(doc)
	if !ok {
		return "", nil
	}
	for _, service := range services {
		endpoint, matched := pdsServiceEndpoint(service)
		if !matched {
			continue
		}
		base, ok := ValidatedPDSBase(endpoint, policy)
		if !ok {
			return "", ErrUnsafeServiceEndpoint
		}
		r.cache.StoreResolved(repoDID, base)
		return base, nil
	}
	r.cache.StoreUnresolved(repoDID)
	return "", nil
}
