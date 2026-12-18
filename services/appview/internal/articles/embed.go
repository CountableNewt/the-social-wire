// Package articles resolves verified standard.site article embeds.
package articles

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
	"golang.org/x/net/html"
	"golang.org/x/sync/singleflight"
)

var invalidURL = errors.New("invalid article URL")
var missingArticle = errors.New("verified article not found")
var unavailable = errors.New("article verification unavailable")

type embed struct {
	DocumentURI     string      `json:"documentUri"`
	PublicationURI  string      `json:"publicationUri"`
	PublicationName string      `json:"publicationName"`
	PublicationURL  string      `json:"publicationUrl"`
	PublicationIcon string      `json:"publicationIconUrl,omitempty"`
	ArticleURL      string      `json:"articleUrl"`
	Title           string      `json:"title"`
	Description     string      `json:"description,omitempty"`
	AuthorDID       string      `json:"authorDid"`
	ContentLabels   []string    `json:"contentLabels,omitempty"`
	Theme           *embedTheme `json:"theme,omitempty"`
}

type cachedEmbed struct {
	value   embed
	expires time.Time
}

type resolver struct {
	logger  *slog.Logger
	page    func(context.Context, string) ([]byte, string, error)
	record  func(context.Context, atproto.ATURI) (*atproto.RepoRecord, error)
	pds     func(context.Context, string) (string, error)
	flights singleflight.Group
	permits chan struct{}
	mu      sync.Mutex
	cache   map[string]cachedEmbed
}

func Register(group *httpx.Group, repo *atproto.RepoClient, logger *slog.Logger) {
	service := &resolver{
		logger: logger,
		page:   loadHTML, permits: make(chan struct{}, 16), cache: make(map[string]cachedEmbed),
		record: func(ctx context.Context, uri atproto.ATURI) (*atproto.RepoRecord, error) {
			return repo.GetRecordWithMetadata(ctx, nil, uri.Repo, uri.Collection, uri.RKey, "")
		},
		pds: repo.Resolver().ResolvePDSBase,
	}
	group.Get("/v1/publications/article-embed", service.handle)
	group.Get("/xrpc/app.thesocialwire.publication.getArticleEmbed", service.handle)
	group.Get("/xrpc/app.thesocialwire.publication.getLinkPreview", service.handlePreview)
}

func (s *resolver) handle(w http.ResponseWriter, r *http.Request) error {
	ctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
	defer cancel()
	if reqctx.ViewerDID(ctx) == "" {
		return responseError(w, http.StatusUnauthorized, "Authentication is required")
	}
	value, err := s.resolve(ctx, r.URL.Query().Get("url"))
	switch {
	case errors.Is(err, invalidURL):
		return responseError(w, http.StatusBadRequest, "Verified article unavailable")
	case errors.Is(err, missingArticle):
		return responseError(w, http.StatusNotFound, "Verified article unavailable")
	case err != nil:
		return responseError(w, http.StatusBadGateway, "Verified article unavailable")
	}
	w.Header().Set("Cache-Control", "private, max-age=300")
	return httpx.OK(w, value)
}

func responseError(w http.ResponseWriter, status int, message string) error {
	w.Header().Set("Cache-Control", "no-store")
	return httpx.JSON(w, status, map[string]string{"error": http.StatusText(status), "message": message})
}

func (s *resolver) resolve(ctx context.Context, raw string) (embed, error) {
	key, err := articleURL(raw)
	if err != nil {
		return embed{}, err
	}
	if cached, ok := s.cached(key); ok {
		return cached.value, nil
	}
	page, err := s.lookup(ctx, key)
	if err != nil {
		return embed{}, err
	}
	return page.article, page.verificationErr
}

func (s *resolver) cached(key string) (cachedEmbed, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	found, ok := s.cache[key]
	return found, ok && time.Now().Before(found.expires)
}

type articlePage struct {
	body            []byte
	finalURL        string
	article         embed
	verificationErr error
}

// A composer preview and a feed card can request the same public article
// concurrently. Keep scraped HTML only for the duration of that lookup.
func (s *resolver) lookup(ctx context.Context, key string) (articlePage, error) {
	if err := ctx.Err(); err != nil {
		return articlePage{}, err
	}
	result := s.flights.DoChan(key, func() (any, error) {
		// A departing caller must not cancel another caller's lookup.
		work, cancel := context.WithTimeout(context.WithoutCancel(ctx), 12*time.Second)
		defer cancel()
		queued := time.Now()
		select {
		case s.permits <- struct{}{}:
			defer func() { <-s.permits }()
		case <-work.Done():
			s.logFailure(work, "queue", queued, work.Err())
			return nil, work.Err()
		}
		started := time.Now()
		body, finalURL, err := s.page(work, key)
		if err != nil {
			s.logFailure(work, "page_fetch", started, err)
			return nil, err
		}
		article, err := s.verify(work, key, finalURL, body)
		if work.Err() != nil {
			return nil, work.Err()
		}
		return articlePage{body, finalURL, article, err}, nil
	})
	select {
	case <-ctx.Done():
		return articlePage{}, ctx.Err()
	case done := <-result:
		if done.Err != nil {
			return articlePage{}, done.Err
		}
		return done.Val.(articlePage), nil
	}
}

// verify resolves and caches the Standard.site article that an already-fetched
// page declares, checking the publication URL before accepting a hosted alias.
func (s *resolver) verify(ctx context.Context, key, finalURL string, body []byte) (embed, error) {
	document, ok := headDocument(body)
	if !ok {
		return embed{}, missingArticle
	}
	if key != finalURL {
		if known, ok := s.cached(finalURL); ok && known.value.ArticleURL == finalURL && known.value.DocumentURI == document.String() {
			s.remember(key, known)
			return known.value, nil
		}
	}
	started := time.Now()
	record, err := s.record(ctx, document)
	if err != nil {
		s.logFailure(ctx, "document_lookup", started, err)
		return embed{}, err
	}
	if !validRecord(record, document) {
		return embed{}, missingArticle
	}
	publicationURI, _ := record.Value["site"].(string)
	publication, ok := subject(publicationURI)
	if !ok || publication.Collection != "site.standard.publication" {
		return embed{}, missingArticle
	}
	started = time.Now()
	pub, err := s.record(ctx, publication)
	if err != nil {
		s.logFailure(ctx, "publication_lookup", started, err)
		return embed{}, err
	}
	if !validRecord(pub, publication) {
		return embed{}, missingArticle
	}
	rawBase, _ := pub.Value["url"].(string)
	base, err := articleURL(rawBase)
	path, _ := record.Value["path"].(string)
	if err != nil || !strings.HasPrefix(path, "/") || strings.HasPrefix(path, "//") {
		return embed{}, missingArticle
	}
	canonical, err := articleURL(strings.TrimRight(base, "/") + path)
	baseURL, _ := url.Parse(base)
	canonicalURL, _ := url.Parse(canonical)
	if err != nil || baseURL.Hostname() != canonicalURL.Hostname() {
		return embed{}, missingArticle
	}
	if canonical != key && canonical != finalURL {
		started := time.Now()
		canonicalPage, canonicalFinalURL, err := s.page(ctx, canonical)
		if err != nil {
			s.logFailure(ctx, "canonical_fetch", started, err)
			return embed{}, err
		}
		backlink, ok := headDocument(canonicalPage)
		if !ok || backlink != document {
			return embed{}, missingArticle
		}
		if canonicalFinalURL != finalURL {
			publisherPage, err := url.Parse(canonicalFinalURL)
			if err != nil || publisherPage.Scheme != canonicalURL.Scheme || !strings.EqualFold(publisherPage.Host, canonicalURL.Host) ||
				!publisherArticleAlias(canonical, canonicalFinalURL, finalURL, path, canonicalPage) {
				return embed{}, missingArticle
			}
		}
	}
	title, _ := record.Value["title"].(string)
	name, _ := pub.Value["name"].(string)
	if title == "" || name == "" {
		return embed{}, missingArticle
	}
	description, _ := record.Value["description"].(string)
	value := embed{
		DocumentURI: document.String(), PublicationURI: publicationURI, PublicationName: name,
		PublicationURL: base, ArticleURL: canonical, Title: title, Description: description,
		AuthorDID: document.Repo, ContentLabels: thinstore.ContentLabelsFromRecord(record.Value),
		PublicationIcon: s.publicationIcon(ctx, publication.Repo, pub.Value["icon"]),
		Theme:           publicationTheme(pub.Value),
	}
	if err := ctx.Err(); err != nil {
		return embed{}, err
	}
	s.remember(key, cachedEmbed{value, time.Now().Add(5 * time.Minute)})
	return value, nil
}

func (s *resolver) remember(key string, entry cachedEmbed) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.cache)+2 > 256 {
		clear(s.cache)
	}
	s.cache[key] = entry
	// Successful alias verification includes a publisher-controlled page
	// declaring the same document, so a later canonical lookup can use it.
	s.cache[entry.value.ArticleURL] = entry
}

// publicationIcon returns an HTTPS image URL for a site.standard.publication
// icon, which is a blob ref (or a legacy HTTPS string). Bridgy relay blobs are
// omitted because they do not serve hot-linked images reliably.
func (s *resolver) publicationIcon(ctx context.Context, repoDID string, icon any) string {
	if raw, ok := icon.(string); ok {
		if parsed, err := url.Parse(raw); err == nil && parsed.Scheme == "https" && parsed.Hostname() != "" && parsed.User == nil {
			return parsed.String()
		}
		return ""
	}
	blob, _ := icon.(map[string]any)
	ref, _ := blob["ref"].(map[string]any)
	cid, _ := ref["$link"].(string)
	if cid == "" || s.pds == nil {
		return ""
	}
	base, err := s.pds(ctx, repoDID)
	if err != nil || base == "" || atproto.RelayHostOmitsListRecordsReverse(base) {
		return ""
	}
	target, err := url.Parse(strings.TrimRight(base, "/") + "/xrpc/com.atproto.sync.getBlob")
	if err != nil || target.Scheme != "https" {
		return ""
	}
	target.RawQuery = url.Values{"did": {repoDID}, "cid": {cid}}.Encode()
	return target.String()
}

func validRecord(record *atproto.RepoRecord, uri atproto.ATURI) bool {
	return record != nil && record.URI == uri.String() && record.Value["$type"] == uri.Collection
}

func articleURL(raw string) (string, error) {
	parsed, err := url.Parse(raw)
	if err != nil || len(raw) > 4096 || parsed.Scheme != "https" || parsed.Hostname() == "" || parsed.User != nil {
		return "", invalidURL
	}
	parsed.Fragment = ""
	parsed.RawFragment = ""
	return parsed.String(), nil
}

func subject(raw string) (atproto.ATURI, bool) {
	uri, ok := atproto.ParseRecordURI(raw)
	_, didErr := atproto.NormalizeDID(uri.Repo)
	if !ok || didErr != nil || strings.ContainsAny(raw, "?#\\ \t\r\n") ||
		!slices.Contains([]string{"site.standard.document", "site.standard.entry", "site.standard.publication"}, uri.Collection) {
		return atproto.ATURI{}, false
	}
	return uri, true
}

func headDocument(body []byte) (atproto.ATURI, bool) {
	tokenizer := html.NewTokenizer(bytes.NewReader(body))
	inHead := false
	for tokenType := tokenizer.Next(); tokenType != html.ErrorToken; tokenType = tokenizer.Next() {
		switch tokenType {
		case html.StartTagToken, html.SelfClosingTagToken:
			token := tokenizer.Token()
			switch token.Data {
			case "body":
				return atproto.ATURI{}, false
			case "head":
				if inHead {
					return atproto.ATURI{}, false
				}
				inHead = true
			case "meta", "link":
				if !inHead {
					continue
				}
				attrs := make(map[string]string, len(token.Attr))
				for _, attr := range token.Attr {
					attrs[attr.Key] = attr.Val
				}
				candidate := ""
				if token.Data == "meta" && (strings.EqualFold(attrs["name"], "at:canonical") || strings.EqualFold(attrs["property"], "at:canonical")) {
					candidate = attrs["content"]
				}
				rels := strings.Fields(attrs["rel"])
				if token.Data == "link" && (slices.Contains(rels, "site.standard.document") || slices.Contains(rels, "site.standard.entry")) {
					candidate = attrs["href"]
				}
				if uri, ok := subject(candidate); ok && uri.Collection != "site.standard.publication" {
					return uri, true
				}
			}
		case html.EndTagToken:
			name, _ := tokenizer.TagName()
			if string(name) == "head" {
				return atproto.ATURI{}, false
			}
		}
	}
	return atproto.ATURI{}, false
}

func loadHTML(ctx context.Context, target string) ([]byte, string, error) {
	for hop := range 4 {
		response, err := atproto.PublicMedia.Open(ctx, target, 12*time.Second, map[string]string{"Accept": "text/html"})
		if err != nil {
			return nil, "", err
		}
		switch response.StatusCode {
		case 301, 302, 303, 307, 308:
			next, err := response.Location()
			response.Body.Close()
			if err != nil || hop == 3 {
				return nil, "", &pageFailure{"redirect", response.StatusCode}
			}
			target, err = articleURL(next.String())
			if err != nil {
				return nil, "", &pageFailure{"redirect", response.StatusCode}
			}
		case http.StatusNotFound:
			response.Body.Close()
			return nil, "", missingArticle
		case http.StatusOK:
			defer response.Body.Close()
			return readPage(response.Body, target)
		default:
			response.Body.Close()
			return nil, "", &pageFailure{"http_status", response.StatusCode}
		}
	}
	return nil, "", unavailable
}

// Both metadata and document discovery stop at the head. Large video pages
// can carry megabytes of player data after all useful tags have arrived.
func completeHead(prefix []byte) bool {
	tokens := html.NewTokenizer(bytes.NewReader(prefix))
	for {
		switch tokens.Next() {
		case html.ErrorToken:
			return false
		case html.StartTagToken:
			name, _ := tokens.TagName()
			if string(name) == "body" {
				return false
			}
		case html.EndTagToken:
			name, _ := tokens.TagName()
			if string(name) == "head" {
				return true
			}
		}
	}
}

func readPage(reader io.Reader, target string) ([]byte, string, error) {
	const limit = 1 << 20
	body, err := io.ReadAll(io.LimitReader(reader, limit+1))
	if err != nil {
		return nil, "", &pageFailure{"body_read", http.StatusOK}
	}
	if len(body) > limit {
		body = body[:limit]
		if !completeHead(body) {
			return nil, "", &pageFailure{"body_limit", http.StatusOK}
		}
	}
	return body, target, nil
}
