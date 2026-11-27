package auth

import (
	"context"
	"errors"
	"log/slog"
	"net/http"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
)

// Dependency diagnostics retain only fixed labels, never upstream URLs or errors.
type dependencyFailure struct {
	stage  string
	reason string
}

func (e *dependencyFailure) Error() string { return dependency.Error() }
func (e *dependencyFailure) Unwrap() error { return dependency }

func dependencyAt(err error, stage string) error {
	if !errors.Is(err, dependency) {
		return err
	}
	failure := &dependencyFailure{stage: stage, reason: "unavailable"}
	var detail *dependencyFailure
	if errors.As(err, &detail) {
		failure.reason = detail.reason
	}
	return failure
}

func dependencyError(ctx context.Context, err error) error {
	stage, reason := "unknown", "unavailable"
	var detail *dependencyFailure
	if errors.As(err, &detail) {
		stage, reason = detail.stage, detail.reason
	}
	slog.WarnContext(ctx, "Authentication dependency unavailable", "stage", stage, "reason", reason)
	return httpx.Errorf(http.StatusServiceUnavailable, "Authentication service is temporarily unavailable.")
}
