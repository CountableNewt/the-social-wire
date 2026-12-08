package ingest

import (
	"bytes"
	"context"
	"crypto/sha256"
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
	"github.com/mmcdole/gofeed"
)

func PrivateRSSPrefix(feed string) string {
	return fmt.Sprintf("rssentry:private:%x:", sha256.Sum256([]byte(feed)))
}

func PrivateRSSArticleID(feed, key string) string {
	return fmt.Sprintf("%s%x", PrivateRSSPrefix(feed), sha256.Sum256([]byte(key)))
}

type PrivateRSSRateLimit struct{ Seconds int }

func (*PrivateRSSRateLimit) Error() string { return "private RSS publisher rate limit" }
func retryDelay(header string, now time.Time) int {
	if seconds, err := strconv.Atoi(header); err == nil && seconds > 0 {
		return min(seconds, 86400)
	}
	if until, err := http.ParseTime(header); err == nil && until.After(now) {
		return min(86400, max(1, int(until.Sub(now).Seconds())))
	}
	return 60
}

// ReadPrivateRSS fetches from the publisher only. No store, shared refresh,
// discovery, or polling operation receives the feed or parsed article data.
func ReadPrivateRSS(ctx context.Context, feed string) ([]thinstore.IndexedContentItem, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	status, headers, body, err := (&Service{}).fetchFeed(ctx, feed, map[string]string{"Accept": "application/rss+xml, application/atom+xml, application/feed+json, application/xml, text/xml", "User-Agent": "the-social-wire/thin-appview"})
	if status == http.StatusTooManyRequests {
		return nil, &PrivateRSSRateLimit{retryDelay(headers.Get("Retry-After"), time.Now())}
	}
	if err != nil || status != http.StatusOK {
		return nil, fmt.Errorf("private feed unavailable")
	}
	parsed, err := gofeed.NewParser().Parse(bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("private feed unavailable")
	}
	// Undated items need a stable sort key across independent page requests.
	now := time.Unix(0, 0).UTC()
	sort.SliceStable(parsed.Items, func(i, j int) bool {
		return itemPublished(parsed.Items[i], now).After(itemPublished(parsed.Items[j], now))
	})
	contents := make([]thinstore.IndexedContentItem, 0, min(200, len(parsed.Items)))
	for _, item := range parsed.Items[:cap(contents)] {
		entry, key := feedContent(feed, item, now)
		entry.URI = PrivateRSSArticleID(feed, key)
		contents = append(contents, entry)
	}
	return contents, nil
}
