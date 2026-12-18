package articles

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
)

func TestResolutionDiagnostics(t *testing.T) {
	const id = "85d1710a-7950-4d3f-9fb3-f3148ca9e913"
	const target = "https://private.example/story?secret=value"
	for _, stage := range []string{"page_fetch", "document_lookup", "publication_lookup", "canonical_fetch"} {
		t.Run(stage, func(t *testing.T) {
			var out bytes.Buffer
			failure := &pageFailure{"http_status", 403}
			s := resolver{logger: slog.New(slog.NewJSONHandler(&out, nil)), permits: make(chan struct{}, 1),
				page: func(_ context.Context, u string) ([]byte, string, error) {
					if stage == "page_fetch" || u != target {
						return nil, "", failure
					}
					return []byte(`<head><link rel="site.standard.document" href="at://did:plc:private/site.standard.document/story"></head>`), u, nil
				},
				record: func(_ context.Context, u atproto.ATURI) (*atproto.RepoRecord, error) {
					doc := u.Collection == "site.standard.document"
					if (doc && stage == "document_lookup") || (!doc && stage == "publication_lookup") {
						return nil, failure
					}
					return &atproto.RepoRecord{URI: u.String(), Value: map[string]any{"$type": u.Collection, "site": "at://did:plc:private/site.standard.publication/blog", "path": "/story", "url": "https://publisher.example"}}, nil
				}}
			_, err := s.resolve(reqctx.WithRequestID(t.Context(), id), target)
			if !errors.Is(err, unavailable) {
				t.Fatal(err)
			}
			var fields map[string]any
			if json.Unmarshal(out.Bytes(), &fields) != nil || fields["stage"] != stage || fields["request_id"] != id || fields["reason"] != "http_status" || fields["upstream_status"] != float64(403) || fields["duration_ms"] == nil || strings.Contains(out.String(), "private") {
				t.Fatal(out.String())
			}
		})
	}
}

func TestDiagnosticRedaction(t *testing.T) {
	var out bytes.Buffer
	s := resolver{logger: slog.New(slog.NewJSONHandler(&out, nil))}
	ctx := reqctx.WithRequestID(t.Context(), "https://secret.example")
	for _, err := range []error{missingArticle, invalidURL} {
		s.logFailure(ctx, "page_fetch", time.Now(), err)
	}
	if out.Len() != 0 {
		t.Fatal(out.String())
	}
	for err, reason := range map[error]string{atproto.ErrPublicTargetUnavailable: "dns_unavailable", atproto.ErrPublicTargetInvalid: "target_rejected", context.DeadlineExceeded: "timeout", &url.Error{URL: "https://secret.example", Err: errors.New("secret")}: "network"} {
		out.Reset()
		s.logFailure(ctx, "page_fetch", time.Now(), err)
		if strings.Contains(out.String(), "secret") || !strings.Contains(out.String(), reason) {
			t.Fatal(out.String())
		}
	}
}
