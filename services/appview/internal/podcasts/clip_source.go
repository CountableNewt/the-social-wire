package podcasts

import (
	"context"
	"fmt"
	"io"
	"math"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
)

const (
	maxClipSeconds     = 600
	clipPaddingSeconds = 3
	maxClipSourceBytes = 16 << 20
)

// clipSource returns a bounded byte range of an MP3 episode around a clip so a
// browser can render the clip when the publisher does not allow cross-origin
// reads. MP3 frames resynchronize after any cut, so the slice decodes alone;
// other containers need their index and are rendered by native clients only.
// The response never exceeds 16 MiB and never streams a whole episode.
func (s *Service) clipSource(w http.ResponseWriter, r *http.Request) error {
	if _, err := viewerOf(r); err != nil {
		return err
	}
	query := r.URL.Query()
	target := query.Get("url")
	start, startErr := strconv.ParseFloat(query.Get("startSeconds"), 64)
	end, endErr := strconv.ParseFloat(query.Get("endSeconds"), 64)
	duration, durationErr := strconv.ParseFloat(query.Get("durationSeconds"), 64)
	if len(target) > 4096 || !PrivateURLAllowed(target) || startErr != nil || endErr != nil || durationErr != nil ||
		!finite(start, end, duration) || start < 0 || end <= start || end-start > maxClipSeconds || duration <= 0 || end > duration+1 {
		return httpx.Errorf(http.StatusBadRequest, "Invalid Clip Range")
	}
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	total, err := s.contentLength(ctx, target)
	if err != nil {
		return err
	}
	bytesPerSecond := float64(total) / duration
	first := int64(math.Max(0, math.Floor((start-clipPaddingSeconds)*bytesPerSecond)))
	last := min(total-1, int64(math.Ceil((end+clipPaddingSeconds)*bytesPerSecond)))
	if last < first || last-first+1 > maxClipSourceBytes {
		return httpx.Errorf(http.StatusRequestEntityTooLarge, "Clip Is Too Large To Prepare Here")
	}
	reply, err := s.media().Stream(ctx, target, fmt.Sprintf("bytes=%d-%d", first, last))
	if err != nil {
		return httpx.Errorf(http.StatusBadGateway, "Episode Audio Could Not Be Loaded")
	}
	defer reply.Body.Close()
	if reply.StatusCode != http.StatusPartialContent || !mp3(reply.Header.Get("Content-Type")) {
		return httpx.Errorf(http.StatusUnsupportedMediaType, "Clips From This Episode Are Available In The iOS App")
	}
	w.Header().Set("Content-Type", "audio/mpeg")
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Clip-Source-Start-Seconds", strconv.FormatFloat(float64(first)/bytesPerSecond, 'f', 3, 64))
	w.WriteHeader(http.StatusOK)
	_, err = io.Copy(w, io.LimitReader(reply.Body, maxClipSourceBytes))
	return err
}

// contentLength asks for the first byte only, learning the size from
// Content-Range without downloading the episode.
func (s *Service) contentLength(ctx context.Context, target string) (int64, error) {
	reply, err := s.media().Stream(ctx, target, "bytes=0-0")
	if err != nil {
		return 0, httpx.Errorf(http.StatusBadGateway, "Episode Audio Could Not Be Loaded")
	}
	defer reply.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(reply.Body, 1024))
	if reply.StatusCode != http.StatusPartialContent {
		return 0, httpx.Errorf(http.StatusUnsupportedMediaType, "Clips From This Episode Are Available In The iOS App")
	}
	if !mp3(reply.Header.Get("Content-Type")) {
		return 0, httpx.Errorf(http.StatusUnsupportedMediaType, "Clips From This Episode Are Available In The iOS App")
	}
	_, size, ok := strings.Cut(reply.Header.Get("Content-Range"), "/")
	total, err := strconv.ParseInt(size, 10, 64)
	if !ok || err != nil || total <= 0 {
		return 0, httpx.Errorf(http.StatusUnsupportedMediaType, "Clips From This Episode Are Available In The iOS App")
	}
	return total, nil
}

func mp3(contentType string) bool {
	kind, _, _ := mime.ParseMediaType(contentType)
	switch strings.ToLower(kind) {
	case "audio/mpeg", "audio/mp3", "audio/x-mpeg", "audio/mpeg3":
		return true
	}
	return false
}

func finite(values ...float64) bool {
	for _, value := range values {
		if math.IsNaN(value) || math.IsInf(value, 0) {
			return false
		}
	}
	return true
}
