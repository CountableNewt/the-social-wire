package articles

import (
	"context"
	"crypto/tls"
	"errors"
	"log/slog"
	"net"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/google/uuid"
)

type pageFailure struct {
	reason string
	status int
}

func (e *pageFailure) Error() string { return unavailable.Error() }
func (e *pageFailure) Unwrap() error { return unavailable }

// Log only controlled fields. Transport errors can contain the full article URL.
func (s *resolver) logFailure(ctx context.Context, stage string, started time.Time, err error) {
	if s.logger == nil || errors.Is(err, missingArticle) || errors.Is(err, invalidURL) {
		return
	}
	var page *pageFailure
	var dns *net.DNSError
	var cert *tls.CertificateVerificationError
	var network net.Error
	reason := "upstream"
	attrs := []slog.Attr{slog.String("stage", stage), slog.Int64("duration_ms", time.Since(started).Milliseconds())}
	if id := reqctx.RequestID(ctx); len(id) == 36 && uuid.Validate(id) == nil {
		attrs = append(attrs, slog.String("request_id", id))
	}
	switch {
	case errors.As(err, &page):
		reason = page.reason
		attrs = append(attrs, slog.Int("upstream_status", page.status))
	case errors.Is(err, context.DeadlineExceeded):
		reason = "timeout"
	case errors.Is(err, context.Canceled):
		reason = "canceled"
	case errors.Is(err, atproto.ErrPublicTargetInvalid):
		reason = "target_rejected"
	case errors.Is(err, atproto.ErrPublicTargetUnavailable), errors.As(err, &dns):
		reason = "dns_unavailable"
	case errors.As(err, &cert):
		reason = "tls_certificate"
	case errors.As(err, &network):
		reason = "network"
		if network.Timeout() {
			reason = "timeout"
		}
	}
	s.logger.LogAttrs(ctx, slog.LevelWarn, "Article resolution failed", append(attrs, slog.String("reason", reason))...)
}
