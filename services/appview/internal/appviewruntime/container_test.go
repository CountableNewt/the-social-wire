package appviewruntime

import (
	"log/slog"
	"strings"
	"testing"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/config"
)

func TestContainerRequiresConsolidatedAppView(t *testing.T) {
	if got, err := ContainerSurface("appview"); err != nil || got != All {
		t.Fatalf("ContainerSurface(appview) = %q, %v", got, err)
	}
	for _, value := range []string{"", "all", "appview ", "web", "reader", "publishing", "scheduling", "analytics", "integrations", "maintenance"} {
		if _, err := ContainerSurface(value); err == nil {
			t.Fatalf("ContainerSurface(%q) accepted an undeployed surface", value)
		}
	}
}

func TestConsolidatedVercelStartupRequiresExternalJobs(t *testing.T) {
	env := config.Env{
		"VERCEL": "1", "APP_ENV": "dev", "RUNTIME_MODE": "serverless",
		"DATABASE_BACKEND": "turso", "PDS_ATTESTATION_RECEIPT_SECRET": "fixture",
		"TURSO_DATABASE_URL": "https://appview.invalid", "TURSO_AUTH_TOKEN": "fixture-appview",
		"SCHEDULING_TURSO_DATABASE_URL": "https://scheduling.invalid", "SCHEDULING_TURSO_AUTH_TOKEN": "fixture-scheduling",
		"JOBS_SECRET": strings.Repeat("j", 32), "CRON_SECRET": strings.Repeat("c", 32),
	}
	for _, mode := range []string{"", "internal"} {
		env["JOBS_RUNNER_MODE"] = mode
		err := runSurface(t.Context(), All, nil, env, slog.Default())
		if err == nil || !strings.Contains(err.Error(), "external jobs") {
			t.Fatalf("consolidated function with runner mode %q returned %v", mode, err)
		}
	}
}
