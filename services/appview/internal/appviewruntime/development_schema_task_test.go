package appviewruntime

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"maps"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/config"
)

const schemaChallenge = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
const schemaRevision = "0123456789012345678901234567890123456789"

func schemaTaskFixture(now time.Time) config.Env {
	hash := sha256.Sum256([]byte(schemaChallenge))
	return config.Env{"DEVELOPMENT_SCHEMA_TASK": "true", "APP_ENV": "dev", "VERCEL_ENV": "preview", "VERCEL_GIT_COMMIT_REF": "dev", "DATABASE_BACKEND": "turso", "RUNTIME_MODE": "serverless", "JOBS_RUNNER_MODE": "external", "SCHEDULING_PUBLIC_ORIGIN": "https://api.testing.thesocialwire.app", "TURSO_DATABASE_URL": developmentAppViewDatabase, "TURSO_AUTH_TOKEN": "private-app-token", "SCHEDULING_TURSO_DATABASE_URL": developmentSchedulingDatabase, "SCHEDULING_TURSO_AUTH_TOKEN": "private-scheduler-token", "SOCIAL_DRAFT_STORAGE_BACKEND": "vercel-blob", "BLOB_READ_WRITE_TOKEN": "vercel_blob_rw_teststore_testsecret", "SOCIAL_DRAFT_STORAGE_KEY": base64.StdEncoding.EncodeToString(make([]byte, 32)), "SCHEDULING_STORAGE_KEY": base64.StdEncoding.EncodeToString(make([]byte, 32)), "PDS_ATTESTATION_RECEIPT_SECRET": "private-attestation", "JOBS_SECRET": strings.Repeat("j", 32), "CRON_SECRET": strings.Repeat("c", 32), "SCHEMA_TASK_CHALLENGE_HASH": hex.EncodeToString(hash[:]), "SCHEMA_TASK_REVISION": schemaRevision, "SCHEMA_TASK_EXPIRES_AT": now.Add(15 * time.Minute).Format(time.RFC3339)}
}
func schemaTaskRequest(t *testing.T, handler http.Handler, action string) *httptest.ResponseRecorder {
	t.Helper()
	body, _ := json.Marshal(map[string]string{"action": action, "revision": schemaRevision, "challenge": schemaChallenge})
	req := httptest.NewRequest(http.MethodPost, developmentSchemaTaskPath, strings.NewReader(string(body)))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, req)
	return w
}
func TestDevelopmentSchemaTaskPreflightHasNoDatabaseSideEffectsAndSuccessIsIdempotent(t *testing.T) {
	now := time.Now()
	env := schemaTaskFixture(now)
	calls := 0
	handler := newDevelopmentSchemaTask(env, func() time.Time { return now }, func(context.Context) error { calls++; return nil })
	if calls != 0 {
		t.Fatal("construction initialized schemas")
	}
	preflight := schemaTaskRequest(t, handler, "preflight")
	if preflight.Code != 200 || calls != 0 {
		t.Fatalf("preflight touched schema or failed: %d %s", preflight.Code, preflight.Body)
	}
	var result map[string]any
	if err := json.Unmarshal(preflight.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result["ready"] != true || result["environment"] != "dev" || result["revision"] != schemaRevision || result["schema"] != developmentSchemaTaskVersion || len(result) != 5 {
		t.Fatalf("unexpected preflight response %+v", result)
	}
	for range 2 {
		w := schemaTaskRequest(t, handler, "initialize")
		if w.Code != 200 || !strings.Contains(w.Body.String(), `"initialized":true`) {
			t.Fatalf("initialization failed: %d %s", w.Code, w.Body)
		}
	}
	if calls != 1 {
		t.Fatalf("success replay initialized %d times", calls)
	}
	if expected, err := ExpectedSchemaDigest(t.Context()); err != nil || result["digest"] != expected {
		t.Fatalf("preflight must report this binary's schema fingerprint: %v %v", result["digest"], err)
	}
	now = now.Add(16 * time.Minute)
	if w := schemaTaskRequest(t, handler, "initialize"); w.Code != 404 || calls != 1 {
		t.Fatal("expired success replay accepted")
	}
}
func TestDevelopmentSchemaTaskFailsClosedForUnsafeOrIncompleteRuntime(t *testing.T) {
	now := time.Now()
	for _, key := range []string{"DEVELOPMENT_SCHEMA_TASK", "APP_ENV", "VERCEL_ENV", "VERCEL_GIT_COMMIT_REF", "DATABASE_BACKEND", "RUNTIME_MODE", "JOBS_RUNNER_MODE", "SCHEDULING_PUBLIC_ORIGIN", "TURSO_DATABASE_URL", "SCHEDULING_TURSO_DATABASE_URL", "TURSO_AUTH_TOKEN", "SCHEDULING_TURSO_AUTH_TOKEN", "SCHEDULING_STORAGE_KEY", "SOCIAL_DRAFT_STORAGE_KEY", "BLOB_READ_WRITE_TOKEN", "PDS_ATTESTATION_RECEIPT_SECRET", "JOBS_SECRET", "CRON_SECRET", "SCHEMA_TASK_CHALLENGE_HASH", "SCHEMA_TASK_REVISION", "SCHEMA_TASK_EXPIRES_AT"} {
		t.Run(key, func(t *testing.T) {
			env := schemaTaskFixture(now)
			env[key] = ""
			calls := 0
			handler := newDevelopmentSchemaTask(env, func() time.Time { return now }, func(context.Context) error { calls++; return nil })
			for _, action := range []string{"preflight", "initialize"} {
				w := schemaTaskRequest(t, handler, action)
				if w.Code != 404 || calls != 0 || w.Body.Len() != 0 {
					t.Fatalf("unsafe %s accepted or leaked details: %d %s", key, w.Code, w.Body)
				}
			}
		})
	}
	for _, change := range []struct{ key, value string }{{"APP_ENV", "prod"}, {"VERCEL_ENV", "production"}, {"VERCEL_GIT_COMMIT_REF", "main"}, {"TURSO_DATABASE_URL", developmentSchedulingDatabase}, {"TURSO_DATABASE_URL", "https://prod-appview.example"}, {"SCHEDULING_TURSO_DATABASE_URL", "https://prod-scheduling.example"}, {"TURSO_DATABASE_URL", developmentAppViewDatabase + "?token=private"}, {"SCHEDULING_PUBLIC_ORIGIN", "https://api.thesocialwire.app"}, {"SCHEMA_TASK_EXPIRES_AT", now.Add(21 * time.Minute).Format(time.RFC3339)}, {"SCHEMA_TASK_EXPIRES_AT", now.Add(-time.Second).Format(time.RFC3339)}} {
		env := schemaTaskFixture(now)
		env[change.key] = change.value
		handler := newDevelopmentSchemaTask(env, func() time.Time { return now }, func(context.Context) error { t.Fatal("unsafe initialization"); return nil })
		if w := schemaTaskRequest(t, handler, "preflight"); w.Code != 404 {
			t.Fatalf("unsafe runtime accepted: %s", change.key)
		}
	}
}
func TestDevelopmentSchemaTaskAcceptsNormalizedDevEndpointsButChecksDraftSecrets(t *testing.T) {
	now := time.Now()
	env := schemaTaskFixture(now)
	env["TURSO_DATABASE_URL"] = strings.Replace(developmentAppViewDatabase, "https:", "libsql:", 1)
	env["SCHEDULING_TURSO_DATABASE_URL"] = strings.Replace(developmentSchedulingDatabase, "https:", "turso:", 1)
	handler := newDevelopmentSchemaTask(env, func() time.Time { return now }, func(context.Context) error { t.Fatal("preflight initialized"); return nil })
	if w := schemaTaskRequest(t, handler, "preflight"); w.Code != 200 {
		t.Fatal("normalized verified Dev endpoints rejected")
	}
	delete(env, "BLOB_READ_WRITE_TOKEN")
	handler = newDevelopmentSchemaTask(env, func() time.Time { return now }, func(context.Context) error { t.Fatal("missing draft secret initialized"); return nil })
	if w := schemaTaskRequest(t, handler, "preflight"); w.Code != 404 {
		t.Fatal("missing Blob token accepted")
	}
}
func TestDevelopmentSchemaTaskRejectsInvalidRequestsWithoutDisclosingSecrets(t *testing.T) {
	now := time.Now()
	handler := newDevelopmentSchemaTask(schemaTaskFixture(now), func() time.Time { return now }, func(context.Context) error { t.Fatal("invalid request initialized"); return nil })
	valid := `{"action":"preflight","revision":"` + schemaRevision + `","challenge":"` + schemaChallenge + `"}`
	for _, spec := range []struct{ method, path, media, body string }{{"GET", developmentSchemaTaskPath, "application/json", valid}, {"POST", "/readyz", "application/json", valid}, {"POST", developmentSchemaTaskPath + "?challenge=private", "application/json", valid}, {"POST", developmentSchemaTaskPath, "text/plain", valid}, {"POST", developmentSchemaTaskPath, "application/json", strings.Replace(valid, schemaChallenge, strings.Repeat("a", 64), 1)}, {"POST", developmentSchemaTaskPath, "application/json", strings.Replace(valid, schemaRevision, strings.Repeat("f", 40), 1)}, {"POST", developmentSchemaTaskPath, "application/json", valid + "{}"}, {"POST", developmentSchemaTaskPath, "application/json", `{"challenge":"` + strings.Repeat("a", 3000) + `"}`}, {"POST", developmentSchemaTaskPath, "application/json", strings.Replace(valid, `"preflight"`, `"delete"`, 1)}, {"POST", developmentSchemaTaskPath, "application/json", strings.Replace(valid, `"action"`, `"unknown"`, 1)}} {
		req := httptest.NewRequest(spec.method, spec.path, strings.NewReader(spec.body))
		req.Header.Set("Content-Type", spec.media)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		if w.Code != 404 || w.Body.Len() != 0 || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("invalid request accepted or leaked: %d %s", w.Code, w.Body)
		}
	}
}
func TestDevelopmentSchemaTaskSerializesInitializationAndSanitizesFailure(t *testing.T) {
	now := time.Now()
	started := make(chan struct{})
	finish := make(chan struct{})
	var calls atomic.Int32
	handler := newDevelopmentSchemaTask(schemaTaskFixture(now), func() time.Time { return now }, func(context.Context) error {
		calls.Add(1)
		close(started)
		<-finish
		return errors.New("private-token private-SQL private-URL")
	})
	done := make(chan *httptest.ResponseRecorder, 1)
	go func() { done <- schemaTaskRequest(t, handler, "initialize") }()
	<-started
	if w := schemaTaskRequest(t, handler, "initialize"); w.Code != 409 || calls.Load() != 1 {
		t.Fatal("concurrent schema initializer accepted")
	}
	if w := schemaTaskRequest(t, handler, "preflight"); w.Code != 200 || calls.Load() != 1 {
		t.Fatal("preflight started another initializer")
	}
	close(finish)
	w := <-done
	if w.Code != 500 || strings.Contains(w.Body.String(), "private") || !strings.Contains(w.Body.String(), "InitializationUnavailable") {
		t.Fatalf("failed initializer leaked diagnostics: %d %s", w.Code, w.Body)
	}
}

func TestDevelopmentSchemaTaskFailureCanRetryAndThenCachesSuccess(t *testing.T) {
	now := time.Now()
	calls := 0
	handler := newDevelopmentSchemaTask(schemaTaskFixture(now), func() time.Time { return now }, func(ctx context.Context) error {
		calls++
		deadline, ok := ctx.Deadline()
		if !ok || deadline.After(now.Add(4*time.Minute)) {
			t.Fatal("initializer did not receive bounded context")
		}
		if calls == 1 {
			return errors.New("private initialization diagnostic")
		}
		return nil
	})
	if w := schemaTaskRequest(t, handler, "initialize"); w.Code != 500 {
		t.Fatal("fixture failure not reported generically")
	}
	for range 2 {
		if w := schemaTaskRequest(t, handler, "initialize"); w.Code != 200 {
			t.Fatal("retry did not succeed")
		}
	}
	if calls != 2 {
		t.Fatalf("unexpected initializer attempts: %d", calls)
	}
}
func TestDevelopmentSchemaTaskEnvironmentIsSnapshotAndOverlongLifetimeStaysDisabled(t *testing.T) {
	now := time.Now()
	env := schemaTaskFixture(now)
	handler := newDevelopmentSchemaTask(env, func() time.Time { return now }, func(context.Context) error { t.Fatal("preflight ran initializer"); return nil })
	env["APP_ENV"] = "prod"
	if w := schemaTaskRequest(t, handler, "preflight"); w.Code != 200 {
		t.Fatal("caller mutation changed validated runtime snapshot")
	}
	env = schemaTaskFixture(now)
	env["SCHEMA_TASK_EXPIRES_AT"] = now.Add(time.Hour).Format(time.RFC3339)
	disabled := newDevelopmentSchemaTask(env, func() time.Time { return now }, func(context.Context) error { t.Fatal("invalid lifetime initialized"); return nil })
	now = now.Add(45 * time.Minute)
	if w := schemaTaskRequest(t, disabled, "preflight"); w.Code != 404 {
		t.Fatal("overlong initial authorization became usable later")
	}
}

func TestSchemaTaskProductionProfileBindsOnlyProductionStores(t *testing.T) {
	now := time.Now()
	env := schemaTaskFixture(now)
	delete(env, "DEVELOPMENT_SCHEMA_TASK")
	for key, value := range map[string]string{"PRODUCTION_SCHEMA_TASK": "true", "APP_ENV": "prod", "VERCEL_ENV": "production", "VERCEL_GIT_COMMIT_REF": "main",
		"SCHEDULING_PUBLIC_ORIGIN": "https://api.thesocialwire.app", "TURSO_DATABASE_URL": productionAppViewDatabase, "SCHEDULING_TURSO_DATABASE_URL": productionSchedulingDatabase} {
		env[key] = value
	}
	handler := newDevelopmentSchemaTask(env, func() time.Time { return now }, func(context.Context) error { return nil })
	preflight := schemaTaskRequest(t, handler, "preflight")
	if preflight.Code != 200 || !strings.Contains(preflight.Body.String(), `"environment":"prod"`) {
		t.Fatalf("production profile rejected: %d %s", preflight.Code, preflight.Body)
	}
	for _, change := range []struct{ key, value string }{{"TURSO_DATABASE_URL", developmentAppViewDatabase}, {"APP_ENV", "dev"}, {"DEVELOPMENT_SCHEMA_TASK", "true"}, {"PRODUCTION_SCHEMA_TASK", "yes"}} {
		mutated := maps.Clone(env)
		mutated[change.key] = change.value
		if newDevelopmentSchemaTask(mutated, func() time.Time { return now }, func(context.Context) error { return nil }).enabled {
			t.Errorf("%s=%s must disable the production task", change.key, change.value)
		}
	}
}
