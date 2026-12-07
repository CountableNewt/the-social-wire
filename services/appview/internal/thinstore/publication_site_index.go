package thinstore

import "slices"

// PublicationSiteIndex groups one author's observed site spellings while keeping
// their original positions. Many RSS publications share the same synthetic author.
type PublicationSiteIndex struct {
	raw         []string
	atURI       map[string][]int
	feedURL     map[string][]int
	siteURL     map[string][]int
	siteOnlyURL map[string][]int
}

func NewPublicationSiteIndex(raw []string) *PublicationSiteIndex {
	index := &PublicationSiteIndex{raw: raw, atURI: make(map[string][]int), feedURL: make(map[string][]int),
		siteURL: make(map[string][]int), siteOnlyURL: make(map[string][]int)}
	for i, site := range raw {
		if key, ok := CanonicalPublicationAtURIKey(site); ok {
			index.atURI[key] = append(index.atURI[key], i)
		}
		feed, hasFeed := NormalizeFeedURL(site)
		if hasFeed {
			index.feedURL[feed] = append(index.feedURL[feed], i)
		}
		if key, ok := NormalizePublicationSiteURL(site); ok {
			index.siteURL[key] = append(index.siteURL[key], i)
			if !hasFeed {
				index.siteOnlyURL[key] = append(index.siteOnlyURL[key], i)
			}
		}
	}
	return index
}

// MatchingSites returns the observed site spellings for a publication scope in
// input order. Like MatchesPublication, a query-bearing feed requires an exact
// feed identity wherever the observed site is itself a valid feed URL.
func (index *PublicationSiteIndex) MatchingSites(scope PublicationScope) []string {
	if !requiresPublicationSiteFilter(scope.PublicationAtURI, scope.PublicationScopeAtURIs, scope.PublicationSiteURLs) {
		return index.raw
	}
	var positions []int
	if scope.PublicationAtURI != nil {
		for key := range PublicationFilterEquivalenceKeys(*scope.PublicationAtURI) {
			positions = append(positions, index.atURI[key]...)
		}
	}
	for _, uri := range scope.PublicationScopeAtURIs {
		if key, ok := CanonicalPublicationAtURIKey(uri); ok {
			positions = append(positions, index.atURI[key]...)
		}
	}
	sites := index.siteURL
	for _, raw := range scope.PublicationSiteURLs {
		if key, ok := NormalizeFeedURL(raw); ok {
			positions = append(positions, index.feedURL[key]...)
			if hasQueryString(key) {
				sites = index.siteOnlyURL
			}
		}
	}
	for _, raw := range scope.PublicationSiteURLs {
		if key, ok := NormalizePublicationSiteURL(raw); ok {
			positions = append(positions, sites[key]...)
		}
	}
	slices.Sort(positions)
	positions = slices.Compact(positions)
	out := make([]string, len(positions))
	for i, pos := range positions {
		out[i] = index.raw[pos]
	}
	return out
}
