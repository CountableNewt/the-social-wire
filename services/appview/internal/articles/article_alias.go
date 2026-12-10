package articles

import (
	"bytes"
	"net/url"
	"strings"

	"golang.org/x/net/html"
)

// publisherArticleAlias reads only the publisher's canonical page, after both
// pages have independently identified the same Standard.site document.
func publisherArticleAlias(canonical, pageURL, shared, path string, canonicalPage []byte) bool {
	base, err := url.Parse(canonical)
	if err != nil {
		return false
	}
	target, err := url.Parse(shared)
	if err != nil {
		return false
	}
	if sameArticleLocation(base, target) {
		return true
	}

	publisherPage, err := url.Parse(pageURL)
	if err != nil {
		return false
	}
	tokenizer := html.NewTokenizer(bytes.NewReader(canonicalPage))
	inHead := false
	for kind := tokenizer.Next(); kind != html.ErrorToken; kind = tokenizer.Next() {
		if kind == html.EndTagToken {
			name, _ := tokenizer.TagName()
			if string(name) == "head" {
				return false
			}
		}
		if kind != html.StartTagToken && kind != html.SelfClosingTagToken {
			continue
		}
		token := tokenizer.Token()
		switch token.Data {
		case "body":
			return false
		case "head":
			inHead = true
		case "link":
			if inHead && aliasLink(token, base, publisherPage, target, path) {
				return true
			}
		}
	}
	return false
}

func sameArticleLocation(a, b *url.URL) bool {
	return a.Scheme == b.Scheme && strings.EqualFold(a.Host, b.Host) &&
		strings.TrimSuffix(a.EscapedPath(), "/") == strings.TrimSuffix(b.EscapedPath(), "/") &&
		withoutTracking(a) == withoutTracking(b)
}

func withoutTracking(u *url.URL) string {
	// Preserve query ordering, duplicates and escaping for functional parameters.
	var kept []string
	for _, part := range strings.Split(u.RawQuery, "&") {
		name, _, _ := strings.Cut(part, "=")
		if !strings.HasPrefix(name, "utm_") && name != "fbclid" && name != "gclid" {
			kept = append(kept, part)
		}
	}
	return strings.Join(kept, "&")
}

func aliasLink(token html.Token, canonical, publisherPage, shared *url.URL, path string) bool {
	var rel, href, mediaType string
	for _, attr := range token.Attr {
		switch attr.Key {
		case "rel":
			rel = strings.ToLower(attr.Val)
		case "href":
			href = strings.TrimSpace(attr.Val)
		case "type":
			mediaType = strings.ToLower(strings.TrimSpace(attr.Val))
		}
	}
	if href == "" {
		return false
	}
	link, err := publisherPage.Parse(href)
	if err != nil || link.Scheme != "https" || link.User != nil {
		return false
	}
	for _, relation := range strings.Fields(rel) {
		switch relation {
		case "canonical", "alternate":
			if (mediaType == "" || mediaType == "text/html") && sameArticleLocation(link, shared) {
				return true
			}
		}
		if relation == "alternate" && mediaType == "application/json+oembed" &&
			link.Host == "pckt.blog" && link.Path == "/oembed" && link.Query().Get("url") == canonical.String() &&
			shared.Host == link.Host && withoutTracking(shared) == "" {
			// Pckt custom domains advertise the article's oEmbed endpoint
			// instead of an HTML alternate for its /b/{blog}/{article} URL.
			parts := strings.SplitN(shared.EscapedPath(), "/", 4)
			return len(parts) == 4 && parts[1] == "b" && parts[2] != "" && "/"+parts[3] == path
		}
	}
	return false
}
