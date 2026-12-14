package podcasts

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

type resolveResult struct {
	Show     Show      `json:"show"`
	Episodes []Episode `json:"episodes"`
	Choices  []Show    `json:"shows,omitempty"`
	Cursor   *string   `json:"cursor,omitempty"`
}

const firstPageSize = 50

// publicRSSAllowed accepts HTTPS feeds whose only query parameters select a
// feed format. Anything else may carry a credential and must use the private
// per-request path instead of the shared catalog.
func publicRSSAllowed(raw string) bool {
	raw = strings.TrimSpace(raw)
	if !PrivateURLAllowed(raw) {
		return false
	}
	parsed, _ := url.Parse(raw)
	query, err := url.ParseQuery(parsed.RawQuery)
	if err != nil || parsed.Fragment != "" {
		return false
	}
	for key, values := range query {
		switch strings.ToLower(key) {
		case "feed", "format":
		default:
			return false
		}
		for _, value := range values {
			switch strings.ToLower(value) {
			case "rss", "rss2", "atom", "rdf", "xml":
			default:
				return false
			}
		}
	}
	return true
}

func (s *Service) resolveRoute(w http.ResponseWriter, r *http.Request) error {
	if _, err := viewerOf(r); err != nil {
		return err
	}
	var input struct {
		URL     string `json:"url"`
		Preview bool   `json:"preview,omitempty"`
		Cursor  string `json:"cursor,omitempty"`
	}
	if err := httpx.DecodeJSON(r, &input, 8<<10); err != nil {
		return err
	}
	raw := strings.TrimSpace(input.URL)
	if raw == "" || len(raw) > 4096 {
		return httpx.Errorf(http.StatusBadRequest, "Enter A Podcast Feed URL")
	}
	if input.Preview && !strings.HasPrefix(strings.ToLower(raw), "https://") || input.Cursor != "" && !input.Preview {
		return httpx.Errorf(http.StatusBadRequest, "Preview Requires An HTTPS Feed")
	}
	resolved, err := s.resolveSource(r.Context(), raw, input.Preview, input.Cursor)
	if err != nil {
		return err
	}
	privateCache(w)
	return httpx.OK(w, resolved)
}

func (s *Service) resolve(ctx context.Context, raw string) (resolveResult, error) {
	return s.resolveSource(ctx, raw, false, "")
}

func (s *Service) resolveSource(ctx context.Context, raw string, preview bool, cursor string) (resolveResult, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	var result resolveResult
	var err error
	switch {
	case strings.HasPrefix(raw, "at://"):
		result, err = s.resolveProtocol(ctx, raw)
	case strings.HasPrefix(raw, "did:") || (!strings.Contains(raw, "/") && !strings.HasPrefix(raw, "https:") && !strings.HasPrefix(raw, "http:")):
		result, err = s.resolveProtocolOwner(ctx, raw)
	default:
		if !publicRSSAllowed(raw) {
			if PrivateURLAllowed(raw) {
				return result, httpx.Named(http.StatusBadRequest, "PrivateFeed", "This Feed Looks Private. Add It As A Private Podcast.")
			}
			return result, httpx.Errorf(http.StatusBadRequest, "Only HTTPS Podcast Feeds Are Supported")
		}
		target, ok := thinstore.NormalizeFeedURL(raw)
		if !ok {
			return result, httpx.Errorf(http.StatusBadRequest, "Only HTTPS Podcast Feeds Are Supported")
		}
		// A Space subscription needs a validated feed, not a completed catalog import.
		if preview {
			page, err := s.fetchRSS(ctx, target, publicRSSAllowed)
			if err != nil {
				return page, err
			}
			return previewPage(page, cursor)
		}
		if page, found, err := s.freshRSSPage(ctx, target); err != nil || found {
			return page, err
		}
		result, err = s.fetchRSS(ctx, target, publicRSSAllowed)
	}
	if err != nil {
		return result, err
	}
	if err := s.savePublicCatalog(ctx, &result); err != nil {
		return result, err
	}
	return firstCatalogPage(ctx, s.Database.Writer(), result)
}

// Use episode IDs so new releases between requests do not shift page boundaries.
func previewPage(page resolveResult, cursor string) (resolveResult, error) {
	sortEpisodes(page.Episodes)
	seen := make(map[string]bool)
	items := page.Episodes[:0]
	for _, episode := range page.Episodes {
		if seen[episode.ID] {
			continue
		}
		seen[episode.ID] = true
		if cursor != "" {
			if cursor == "rss:"+episode.ID {
				cursor = ""
			}
			continue
		}
		if len(items) == firstPageSize {
			next := "rss:" + items[len(items)-1].ID
			page.Cursor = &next
			break
		}
		items = append(items, episode)
	}
	if cursor != "" {
		return resolveResult{}, httpx.Errorf(http.StatusBadRequest, "Invalid Cursor")
	}
	page.Episodes = items
	return page, nil
}

func sortEpisodes(episodes []Episode) {
	sort.SliceStable(episodes, func(i, j int) bool {
		left, right := episodeTime(episodes[i].PublishedAt), episodeTime(episodes[j].PublishedAt)
		if left != right {
			return left > right
		}
		return episodes[i].ID > episodes[j].ID
	})
}

func episodeTime(raw string) float64 {
	if published, ok := parsePodcastDate(raw, true); ok {
		return float64(published.UnixMicro()) / 1e6
	}
	return 0
}

func (s *Service) fetchRSS(ctx context.Context, raw string, allowed func(string) bool) (resolveResult, error) {
	var result resolveResult
	body, err := s.media().Fetch(ctx, raw, atproto.FetchOptions{MaximumBytes: 32 << 20, ValidateURL: allowed})
	if err != nil {
		return result, httpx.Errorf(http.StatusBadGateway, "Podcast Feed Could Not Be Loaded")
	}
	result.Show, result.Episodes, err = ParseRSS(body, raw)
	if err != nil || len(result.Episodes) == 0 {
		return result, httpx.Errorf(http.StatusBadRequest, "No Audio Episodes Found")
	}
	return result, nil
}

func (s *Service) resolveProtocol(ctx context.Context, raw string) (resolveResult, error) {
	var result resolveResult
	uri, valid := atproto.ParseRecordURI(raw)
	collection := ProtocolCollections[uri.Collection]
	if !valid || collection == "" || s.Repo == nil {
		return result, httpx.Errorf(http.StatusBadRequest, "Unsupported Podcast Source")
	}
	record, err := s.Repo.GetRecordByATURI(ctx, nil, raw)
	if err != nil || record == nil {
		return result, httpx.Errorf(http.StatusBadRequest, "Unsupported Podcast Source")
	}
	pds, err := s.Repo.Resolver().ResolvePDSBaseStrict(ctx, uri.Repo, atproto.EndpointPublicHTTPS)
	if err != nil {
		return result, httpx.Errorf(http.StatusBadGateway, "Podcast Repository Could Not Be Loaded")
	}
	show, err := ProtocolShow(raw, record, pds)
	if err != nil {
		return result, httpx.Errorf(http.StatusBadRequest, "Unsupported Podcast Source")
	}
	episodes := []Episode{}
	err = s.walkRecords(ctx, uri.Repo, collection, func(row atproto.RepoRecord) {
		provenance, ok := atproto.ParseRecordURI(row.URI)
		if !ok || provenance.Repo != uri.Repo || provenance.Collection != collection {
			return
		}
		if item := ProtocolEpisode(row.URI, row.Value, show, pds); item != nil {
			episodes = append(episodes, *item)
		}
	})
	if err != nil {
		return result, httpx.Errorf(http.StatusBadGateway, "Podcast Repository Could Not Be Loaded")
	}
	return resolveResult{Show: show, Episodes: episodes}, nil
}

func (s *Service) resolveProtocolOwner(ctx context.Context, owner string) (resolveResult, error) {
	var result resolveResult
	if s.Repo == nil || owner == "" {
		return result, httpx.ErrNotFound
	}
	keys := make([]string, 0, len(ProtocolCollections))
	for collection := range ProtocolCollections {
		keys = append(keys, collection)
	}
	sort.Strings(keys)
	choices := []Show{}
	for _, collection := range keys {
		err := s.walkRecords(ctx, owner, collection, func(row atproto.RepoRecord) {
			if show, err := ProtocolShow(row.URI, row.Value, ""); err == nil {
				choices = append(choices, show)
			}
		})
		if err != nil && ctx.Err() != nil {
			return result, ctx.Err()
		}
	}
	if len(choices) == 0 {
		return result, httpx.Errorf(http.StatusNotFound, "No Podcast Shows Found")
	}
	result, err := s.resolveProtocol(ctx, choices[0].ID)
	result.Choices = choices
	return result, err
}

func (s *Service) walkRecords(ctx context.Context, owner, collection string, visit func(atproto.RepoRecord)) error {
	cursor := ""
	seen := map[string]bool{}
	for range 20 {
		rows, next, err := s.Repo.ListRecords(ctx, nil, atproto.ListRecordsParams{Repo: owner, Collection: collection, Limit: 100, Cursor: cursor, RequireResolvedRepository: true})
		if err != nil {
			return err
		}
		for _, row := range rows {
			visit(row)
		}
		if next == "" {
			return nil
		}
		if seen[next] {
			return errors.New("podcast repository cursor repeated")
		}
		seen[next] = true
		cursor = next
	}
	return errors.New("podcast repository is too large")
}

// savePublicCatalog merges a resolved show into the shared catalog, keeping the
// first canonical identity for feeds, protocol URIs and podcast GUIDs.
func (s *Service) savePublicCatalog(ctx context.Context, result *resolveResult) error {
	show := &result.Show
	now := s.unixNow()
	return s.Database.Write(ctx, func(tx *sql.Tx) error {
		var raw string
		feed, source, guid := stringPtr(show.FeedURL), stringPtr(show.SourceURI), stringPtr(show.Guid)
		err := tx.QueryRowContext(ctx, `SELECT show_json FROM podcast_catalog_shows WHERE id=?
			OR (?<>'' AND feed_url=?) OR (?<>'' AND source_uri=?)
			OR id=(SELECT canonical_id FROM podcast_catalog_aliases WHERE alias=? AND entity_kind='show')
			ORDER BY CASE WHEN id=? THEN 0 ELSE 1 END,id LIMIT 1`,
			show.ID, feed, feed, source, source, "guid:"+guid, show.ID).Scan(&raw)
		newShow := errors.Is(err, sql.ErrNoRows)
		if err != nil && !newShow {
			return err
		}
		if err == nil {
			var prior Show
			if err = json.Unmarshal([]byte(raw), &prior); err != nil {
				return err
			}
			if show.SourceKind == "atproto" && prior.ID != show.ID {
				if _, err = tx.ExecContext(ctx, `INSERT OR IGNORE INTO podcast_catalog_aliases VALUES(?,?,'show')`, show.ID, prior.ID); err != nil {
					return err
				}
				prior.SourceURI, prior.EpisodeCollection = show.SourceURI, show.EpisodeCollection
				*show = prior
			} else if show.SourceKind == "rss" {
				show.ID, show.SourceURI, show.SourceKind, show.EpisodeCollection = prior.ID, prior.SourceURI, prior.SourceKind, prior.EpisodeCollection
				if show.Guid == nil {
					show.Guid = prior.Guid
				}
				if len(show.Hosts) == 0 {
					show.Hosts = prior.Hosts
				}
			}
		}
		body, err := json.Marshal(show)
		if err != nil {
			return err
		}
		if _, err = tx.ExecContext(ctx, `INSERT INTO podcast_catalog_shows(id,feed_url,source_kind,source_uri,show_json,updated_at,refreshed_at,failures)
			VALUES(?,?,?,?,?,?,?,0)
			ON CONFLICT(id) DO UPDATE SET show_json=excluded.show_json,source_uri=coalesce(excluded.source_uri,podcast_catalog_shows.source_uri),
			updated_at=excluded.updated_at,refreshed_at=excluded.refreshed_at,failures=0`,
			show.ID, nullable(show.FeedURL), show.SourceKind, nullable(show.SourceURI), string(body), now, now); err != nil {
			return err
		}
		if err := savePublicEpisodes(ctx, tx, show.ID, result.Episodes, now, newShow); err != nil {
			return err
		}
		aliases := []string{feed, source}
		if show.Guid != nil {
			aliases = append(aliases, "guid:"+*show.Guid)
		}
		var bindings []any
		for _, alias := range aliases {
			if alias != "" {
				bindings = append(bindings, alias, show.ID)
			}
		}
		if len(bindings) > 0 {
			_, err = tx.ExecContext(ctx, "INSERT OR IGNORE INTO podcast_catalog_aliases(alias,canonical_id,entity_kind) VALUES "+
				strings.TrimSuffix(strings.Repeat("(?,?,'show'),", len(bindings)/2), ","), bindings...)
			return err
		}
		return nil
	})
}

func stringPtr(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}

func nullable(value *string) any {
	if value == nil || *value == "" {
		return nil
	}
	return *value
}
