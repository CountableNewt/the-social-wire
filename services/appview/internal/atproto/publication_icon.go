package atproto

import (
	"context"
	"net/url"
	"strings"
)

// PublicationIconURL returns an HTTPS image URL for a site.standard.publication
// icon, which is a blob ref (or a legacy HTTPS string). Bridgy relay blobs are
// omitted because they do not serve hot-linked images reliably.
func PublicationIconURL(ctx context.Context, repoDID string, icon any, pds func(context.Context, string) (string, error)) string {
	if raw, ok := icon.(string); ok {
		if parsed, err := url.Parse(strings.TrimSpace(raw)); err == nil && parsed.Scheme == "https" && parsed.Hostname() != "" && parsed.User == nil {
			return parsed.String()
		}
		return ""
	}
	blob, _ := icon.(map[string]any)
	ref, _ := blob["ref"].(map[string]any)
	cid, _ := ref["$link"].(string)
	if cid == "" || pds == nil {
		return ""
	}
	base, err := pds(ctx, repoDID)
	if err != nil || base == "" || RelayHostOmitsListRecordsReverse(base) {
		return ""
	}
	target, err := url.Parse(strings.TrimRight(base, "/") + "/xrpc/com.atproto.sync.getBlob")
	if err != nil || target.Scheme != "https" {
		return ""
	}
	target.RawQuery = url.Values{"did": {repoDID}, "cid": {cid}}.Encode()
	return target.String()
}
