package backend

import (
	"context"
	"errors"
	"net/http"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/scheduling/oauthclient"
)

// scheduleCreateError retains the cause for error handling without exposing its
// message, which may contain private request or database details.
type scheduleCreateError struct {
	phase string
	cause error
}

func (e *scheduleCreateError) Error() string { return "schedule creation failed during " + e.phase }
func (e *scheduleCreateError) Unwrap() error { return e.cause }

func (s *Service) logCreateFailure(ctx context.Context, err error) {
	if s.logger == nil {
		return
	}
	phase := "unknown"
	var failure *scheduleCreateError
	if errors.As(err, &failure) {
		phase = failure.phase
	}
	status, code := 0, "unknown"
	var upstream *oauthclient.XRPCError
	if errors.As(err, &upstream) {
		if upstream.Status >= 100 && upstream.Status <= 599 {
			status = upstream.Status
		}
		// Never accept an arbitrary upstream string as a log field.
		switch upstream.Code {
		case "invalid_grant", "invalid_client", "invalid_client_metadata", "invalid_scope", "use_dpop_nonce",
			"RecordNotFound", "InvalidRequest", "ExpiredToken", "AuthenticationRequired", "InvalidToken",
			"RecordAlreadyExists", "InvalidSwap", "RateLimitExceeded", "InvalidRecord", "InvalidRecordKey", "InvalidType", "LexiconNotFound":
			code = upstream.Code
		}
	} else if errors.Is(err, context.DeadlineExceeded) {
		code = "deadline_exceeded"
	} else if errors.Is(err, context.Canceled) {
		code = "canceled"
	} else if errors.Is(err, oauthclient.ErrNotConfigured) {
		code = "not_configured"
	}
	response := safeScheduleError(err)
	s.logger.WarnContext(ctx, "Scheduling create failed", "phase", phase, "response_status", responseStatus(response), "upstream_status", status, "error_code", code)
}

func responseStatus(err error) int {
	// The HTTP response mapping remains the sole source of its public status.
	var apiError *httpx.Error
	if errors.As(err, &apiError) {
		return apiError.Status
	}
	return http.StatusBadGateway
}
