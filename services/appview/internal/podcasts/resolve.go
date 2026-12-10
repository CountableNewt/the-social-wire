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
		URL string `json:"url"`
	}
	if err := httpx.DecodeJSON(r, &input, 8<<10); err != nil {
		return err
	}
	raw := strings.TrimSpace(input.URL)
	if raw == "" || len(raw) > 4096 {
		return httpx.Errorf(http.StatusBadRequest, "Enter A Podcast Feed URL")
	}
	resolved, err := s.resolve(r.Context(), raw)
	if err != nil {
		return err
	}
	privateCache(w)
	return httpx.OK(w, resolved)
}

func (s *Service) resolve(ctx context.Context, raw string) (resolveResult, error) {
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
		result, err = s.fetchRSS(ctx, target, publicRSSAllowed)
	}
	if err != nil {
		return result, err
	}
	if err := s.savePublicCatalog(ctx, &result); err != nil {
		return result, err
	}
	sortEpisodes(result.Episodes)
	if len(result.Episodes) > firstPageSize {
		last := result.Episodes[firstPageSize-1].ID
		result.Episodes, result.Cursor = result.Episodes[:firstPageSize], &last
	}
	return result, nil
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
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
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
		for index := range result.Episodes {
			item := &result.Episodes[index]
			item.ShowID = show.ID
			if err := savePublicEpisode(ctx, tx, item, now); err != nil {
				return err
			}
		}
		aliases := []string{feed, source}
		if show.Guid != nil {
			aliases = append(aliases, "guid:"+*show.Guid)
		}
		for _, alias := range aliases {
			if alias != "" {
				if _, err = tx.ExecContext(ctx, `INSERT OR IGNORE INTO podcast_catalog_aliases VALUES(?,?,'show')`, alias, show.ID); err != nil {
					return err
				}
			}
		}
		return nil
	})
}

func savePublicEpisode(ctx context.Context, tx *sql.Tx, item *Episode, now float64) error {
	if item.Guid != nil {
		var priorID, raw string
		err := tx.QueryRowContext(ctx, `SELECT id,episode_json FROM podcast_catalog_episodes WHERE show_id=? AND guid=?`, item.ShowID, *item.Guid).Scan(&priorID, &raw)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if err == nil {
			var prior Episode
			if err := json.Unmarshal([]byte(raw), &prior); err != nil {
				return err
			}
			if item.SourceURI == nil {
				item.SourceURI = prior.SourceURI
			}
			if len(item.Chapters) == 0 && stringPtr(item.ChapterSourceURL) == stringPtr(prior.ChapterSourceURL) {
				item.Chapters = prior.Chapters
			}
			if priorID != item.ID {
				if _, err = tx.ExecContext(ctx, `INSERT OR IGNORE INTO podcast_catalog_aliases VALUES(?,?,'episode')`, item.ID, priorID); err != nil {
					return err
				}
				item.ID = priorID
			}
		}
	}
	data, err := json.Marshal(item)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO podcast_catalog_episodes(id,show_id,guid,episode_json,published_at,updated_at) VALUES(?,?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET episode_json=excluded.episode_json,published_at=excluded.published_at,updated_at=excluded.updated_at`,
		item.ID, item.ShowID, nullable(item.Guid), string(data), episodeTime(item.PublishedAt), now)
	return err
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
