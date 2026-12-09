package appviewruntime

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/config"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func spaceTaskEnvironment(now time.Time) config.Env {
	challenge := sha256.Sum256([]byte(strings.Repeat("c", 64)))
	database := sha256.Sum256([]byte("https://retained-appview.turso.io"))
	return config.Env{"SPACE_SCHEMA_TASK": "true", "SPACE_SCHEMA_TARGET": "preview", "APP_ENV": "dev", "VERCEL_ENV": "preview", "VERCEL_GIT_COMMIT_REF": "dev", "RUNTIME_MODE": "serverless", "DATABASE_BACKEND": "turso", "JOBS_RUNNER_MODE": "external", "TURSO_DATABASE_URL": "libsql://retained-appview.turso.io", "TURSO_AUTH_TOKEN": "secret", "SPACE_SCHEMA_REVISION": strings.Repeat("a", 40), "SPACE_SCHEMA_DATABASE_HASH": hex.EncodeToString(database[:]), "SPACE_SCHEMA_CHALLENGE_HASH": hex.EncodeToString(challenge[:]), "SPACE_SCHEMA_EXPIRES_AT": now.Add(15 * time.Minute).Format(time.RFC3339)}
}
func taskPost(handler http.Handler, action string) *httptest.ResponseRecorder {
	r := httptest.NewRequest("POST", spaceSchemaTaskPath, strings.NewReader(`{"action":"`+action+`","revision":"`+strings.Repeat("a", 40)+`","challenge":"`+strings.Repeat("c", 64)+`"}`))
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, r)
	return w
}
func TestSpaceSchemaTaskExplicitBoundedMutation(t *testing.T) {
	now := time.Now()
	env := spaceTaskEnvironment(now)
	writes := 0
	handler := newSpaceSchemaTask(env, func() time.Time { return now }, func(_ context.Context, mutate bool) error {
		if mutate {
			writes++
		}
		return nil
	})
	if writes != 0 {
		t.Fatal("construction mutated")
	}
	if w := taskPost(handler, "preflight"); w.Code != 200 || writes != 0 {
		t.Fatal("preflight mutated")
	}
	if w := taskPost(handler, "initialize"); w.Code != 200 || writes != 1 {
		t.Fatalf("initialize %d %d", w.Code, writes)
	}
	now = now.Add(30 * time.Minute)
	if w := taskPost(handler, "initialize"); w.Code != 404 || writes != 1 {
		t.Fatal("expired mutation")
	}
}
func TestSpaceSchemaTaskRejectsUnboundTargetAndMissingDevelopmentReceipt(t *testing.T) {
	now := time.Now()
	for _, field := range []string{"SPACE_SCHEMA_TASK", "APP_ENV", "VERCEL_ENV", "VERCEL_GIT_COMMIT_REF", "SPACE_SCHEMA_REVISION", "SPACE_SCHEMA_DATABASE_HASH", "SPACE_SCHEMA_CHALLENGE_HASH", "SPACE_SCHEMA_EXPIRES_AT", "TURSO_AUTH_TOKEN"} {
		env := spaceTaskEnvironment(now)
		env[field] = ""
		handler := newSpaceSchemaTask(env, func() time.Time { return now }, func(context.Context, bool) error { t.Fatal("unsafe execution"); return nil })
		if w := taskPost(handler, "initialize"); w.Code != 404 {
			t.Fatalf("accepted %s", field)
		}
	}
	env := spaceTaskEnvironment(now)
	env["SPACE_SCHEMA_TARGET"] = "production"
	env["APP_ENV"] = "prod"
	env["VERCEL_ENV"] = "production"
	env["VERCEL_GIT_COMMIT_REF"] = "main"
	handler := newSpaceSchemaTask(env, func() time.Time { return now }, func(context.Context, bool) error { t.Fatal("missing dev receipt"); return nil })
	if w := taskPost(handler, "initialize"); w.Code != 404 {
		t.Fatal("production without dev receipt")
	}
}

func TestAdditiveSchemaTaskRejectsUnrecognizedSchema(t *testing.T) {
	now := time.Now()
	env := spaceTaskEnvironment(now)
	env["APPVIEW_ADDITIVE_SCHEMA"] = "unknown-schema"
	handler := newSpaceSchemaTask(env, func() time.Time { return now }, func(context.Context, bool) error {
		t.Fatal("unknown schema triggered a database operation")
		return nil
	})
	if w := taskPost(handler, "initialize"); w.Code != http.StatusNotFound {
		t.Fatalf("unexpected response %d", w.Code)
	}
}
