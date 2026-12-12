package podcasts

import (
	"net/http"
	"strings"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
)

// ClipCollection is the public record a viewer writes to their own repository
// when publishing a clip. Its audio blob lives on the author's PDS.
const ClipCollection = "app.thesocialwire.podcast.clip"

type publicClip struct {
	URI          string   `json:"uri"`
	AuthorDID    string   `json:"authorDid"`
	Title        string   `json:"title"`
	Text         *string  `json:"text,omitempty"`
	ShowTitle    string   `json:"showTitle"`
	EpisodeTitle string   `json:"episodeTitle"`
	ArtworkURL   *string  `json:"artworkUrl,omitempty"`
	AudioURL     string   `json:"audioUrl"`
	AudioType    string   `json:"audioMimeType"`
	StartMs      float64  `json:"startMs"`
	EndMs        float64  `json:"endMs"`
	PostURI      *string  `json:"postUri,omitempty"`
	CreatedAt    string   `json:"createdAt"`
	Transcript   []string `json:"transcript"`
}

// publicClip resolves a published clip for share pages and embeds. It reads the
// author's public record and points at its PDS blob; nothing is cached here.
func (s *Service) publicClip(w http.ResponseWriter, r *http.Request) error {
	raw := r.URL.Query().Get("uri")
	uri, ok := atproto.ParseRecordURI(raw)
	if !ok || uri.Collection != ClipCollection || !strings.HasPrefix(uri.Repo, "did:") || s.Repo == nil {
		return httpx.ErrNotFound
	}
	record, err := s.Repo.GetRecordByATURI(r.Context(), nil, raw)
	if err != nil || record == nil {
		return httpx.ErrNotFound
	}
	pds, err := s.Repo.Resolver().ResolvePDSBaseStrict(r.Context(), uri.Repo, atproto.EndpointPublicHTTPS)
	if err != nil {
		return httpx.Errorf(http.StatusBadGateway, "Clip Could Not Be Loaded")
	}
	clip, ok := decodePublicClip(raw, uri.Repo, record, pds)
	if !ok {
		return httpx.ErrNotFound
	}
	w.Header().Set("Cache-Control", "public, max-age=300")
	return httpx.OK(w, map[string]any{"clip": clip})
}

func decodePublicClip(uri, did string, record map[string]any, pds string) (publicClip, bool) {
	if record["$type"] != ClipCollection {
		return publicClip{}, false
	}
	show, episode, audio := rowObject(record, "show"), rowObject(record, "episode"), rowObject(record, "audio")
	start, end := rowNumber(record, "startMs"), rowNumber(record, "endMs")
	title, created := rowString(record, "title"), rowString(record, "createdAt")
	showTitle, episodeTitle := rowString(show, "title"), rowString(episode, "title")
	mimeType := rowString(audio, "mimeType")
	cid := extractBlobLink(audio)
	if start == nil || end == nil || *start < 0 || *end <= *start || *end-*start > maxClipSeconds*1000 ||
		title == nil || created == nil || showTitle == nil || episodeTitle == nil || mimeType == nil || cid == "" ||
		!strings.HasPrefix(*mimeType, "audio/") {
		return publicClip{}, false
	}
	audioURL := buildSyncGetBlobURL(pds, did, cid)
	if audioURL == "" {
		return publicClip{}, false
	}
	transcript := []string{}
	for _, value := range rowArray(record, "transcript") {
		if line, ok := value.(string); ok && len(transcript) < 200 {
			transcript = append(transcript, prefix(line, 1000))
		}
	}
	post := rowString(record, "postUri")
	if post != nil {
		if parsed, ok := atproto.ParseRecordURI(*post); !ok || parsed.Repo != did || parsed.Collection != "app.bsky.feed.post" {
			post = nil
		}
	}
	return publicClip{
		URI: uri, AuthorDID: did, Title: prefix(*title, 300), Text: rowString(record, "text"),
		ShowTitle: prefix(*showTitle, 512), EpisodeTitle: prefix(*episodeTitle, 512), ArtworkURL: safeURL(rowString(show, "artworkUrl")),
		AudioURL: audioURL, AudioType: *mimeType, StartMs: *start, EndMs: *end, PostURI: post, CreatedAt: *created, Transcript: transcript,
	}, true
}
