package auth

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"testing"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
)

func TestDependencyDiagnosticsPreserveClassificationAndExcludeSecrets(t *testing.T) {
	var output bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&output, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	const secret = "https://private.example/path?token=secret-access-token"
	err := dependencyAt(fmt.Errorf("raw network failure at %s: %w", secret,
		&dependencyFailure{reason: "transport"}), "protected-resource")
	if !errors.Is(err, dependency) || err.Error() != dependency.Error() {
		t.Fatalf("dependency classification changed: %v", err)
	}
	response := dependencyError(context.Background(), err)
	if httpx.StatusOf(response) != http.StatusServiceUnavailable || response.Error() != "Authentication service is temporarily unavailable." {
		t.Fatalf("public response changed: %v", response)
	}
	if strings.Contains(output.String(), secret) || strings.Contains(output.String(), "raw network failure") || strings.Contains(output.String(), "secret-access-token") {
		t.Fatalf("sensitive dependency details logged: %s", &output)
	}
	var event map[string]any
	if err := json.Unmarshal(output.Bytes(), &event); err != nil {
		t.Fatal(err)
	}
	if event["stage"] != "protected-resource" || event["reason"] != "transport" {
		t.Fatalf("missing fixed diagnostic labels: %v", event)
	}
}

func TestDependencyStageDoesNotReclassifyInvalidAuthentication(t *testing.T) {
	if got := dependencyAt(invalid, "jwks"); got != invalid || errors.Is(got, dependency) {
		t.Fatalf("invalid authentication became a dependency failure: %v", got)
	}
	err := dependencyAt(dependency, "pds-session")
	var detail *dependencyFailure
	if !errors.Is(err, dependency) || !errors.As(err, &detail) || detail.stage != "pds-session" || detail.reason != "unavailable" {
		t.Fatalf("bare dependency lost its stage: %v", err)
	}
}
