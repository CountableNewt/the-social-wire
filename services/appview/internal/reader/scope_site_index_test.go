package reader

import (
	"fmt"
	"reflect"
	"testing"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

// The original pairwise matcher is the reference for identity and ordering.
func pairwiseScopeSites(scopes []thinstore.PublicationScope, byAuthor map[string][]string) []feedMatch {
	out := make([]feedMatch, 0, len(scopes))
	for _, scope := range scopes {
		var sites []string
		if scope.PublicationAtURI != nil || len(scope.PublicationScopeAtURIs)+len(scope.PublicationSiteURLs) > 0 {
			for _, raw := range byAuthor[scope.AuthorDID] {
				if thinstore.MatchesPublication(&raw, scope.PublicationAtURI, scope.PublicationScopeAtURIs, scope.PublicationSiteURLs) {
					sites = append(sites, raw)
				}
			}
			if len(sites) == 0 {
				continue
			}
		}
		out = append(out, feedMatch{scope.AuthorDID, scope.PublicationID, sites})
	}
	return out
}

func TestScopeSiteIndexMatchesPairwise(t *testing.T) {
	uri := "at://did:plc:ABC/site.standard.publication/key"
	legacy := "at://did:plc:abc/com.standard.publication/key"
	byAuthor := map[string][]string{
		"shared": {"https://rss.test/feed?a", "http://rss.test/feed?b#fragment", "https://rss.test/feed", uri, legacy, "https:///relative?q", "unparseable%"},
		"other":  {"https://rss.test/feed?a"},
	}
	scopes := []thinstore.PublicationScope{
		{AuthorDID: "shared", PublicationAtURI: &uri, PublicationScopeAtURIs: []string{uri, legacy}},
		{AuthorDID: "shared", PublicationScopeAtURIs: []string{uri}},
		{AuthorDID: "shared", PublicationSiteURLs: []string{"rss.test/feed?a"}},
		{AuthorDID: "shared", PublicationSiteURLs: []string{"https://rss.test/feed", "https://rss.test/feed?b", "https:///relative?q"}},
		{AuthorDID: "shared", PublicationSiteURLs: []string{"https://rss.test/feed"}},
		{AuthorDID: "shared"}, {AuthorDID: "absent", PublicationSiteURLs: []string{"https://rss.test/feed"}},
		{AuthorDID: "other", PublicationSiteURLs: []string{"https://rss.test/feed"}},
	}
	for i := range scopes {
		scopes[i].PublicationID = fmt.Sprint(i)
	}
	if got, want := matchScopeSites(scopes, byAuthor), pairwiseScopeSites(scopes, byAuthor); !reflect.DeepEqual(got, want) {
		t.Fatalf("site matches differ:\nindexed %#v\npairwise %#v", got, want)
	}
}

func BenchmarkSubscribedSiteMatching500(b *testing.B) {
	const n = 500
	scopes := make([]thinstore.PublicationScope, n)
	sites := make([]string, n)
	for i := range sites {
		sites[i] = fmt.Sprintf("https://rss.example/articles?channel=%d", i)
		scopes[i] = thinstore.PublicationScope{AuthorDID: thinstore.RssAuthorDID, PublicationID: fmt.Sprint(i), PublicationSiteURLs: []string{sites[i]}}
	}
	byAuthor := map[string][]string{thinstore.RssAuthorDID: sites}
	for _, impl := range []struct {
		name string
		run  func([]thinstore.PublicationScope, map[string][]string) []feedMatch
	}{{"pairwise", pairwiseScopeSites}, {"indexed", matchScopeSites}} {
		b.Run(impl.name, func(b *testing.B) {
			b.ReportAllocs()
			for b.Loop() {
				if got := impl.run(scopes, byAuthor); len(got) != n {
					b.Fatal(len(got))
				}
			}
		})
	}
}
