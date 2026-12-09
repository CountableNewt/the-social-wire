package appviewruntime

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"io"
	"log"
	"mime"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/config"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/drafts"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/market"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reader"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

const articleFenceSchema = "appview-spaces-v2-article-fence"
const spaceSchemaTaskPath = "/_internal/space-schema-initialize"

type spaceSchemaTask struct {
	env     config.Env
	now     func() time.Time
	run     func(context.Context, bool) error
	expires time.Time
	hash    []byte
	enabled bool
	mu      sync.Mutex
}

func schemaTaskHex(value string, size int) bool {
	if len(value) != size || strings.ToLower(value) != value {
		return false
	}
	_, err := hex.DecodeString(value)
	return err == nil
}
func normalizedSpaceDatabase(env config.Env) (string, bool) {
	u, err := url.Parse(env.String("TURSO_DATABASE_URL"))
	if err != nil || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.ForceQuery || (u.Path != "" && u.Path != "/") || (u.Scheme != "libsql" && u.Scheme != "turso" && u.Scheme != "https") {
		return "", false
	}
	u.Scheme = "https"
	u.Path = ""
	return u.String(), true
}
func newSpaceSchemaTask(env config.Env, now func() time.Time, run func(context.Context, bool) error) *spaceSchemaTask {
	t := &spaceSchemaTask{env: env, now: now, run: run}
	t.expires, _ = time.Parse(time.RFC3339, env.String("SPACE_SCHEMA_EXPIRES_AT"))
	t.hash, _ = hex.DecodeString(env.String("SPACE_SCHEMA_CHALLENGE_HASH"))
	branch, app, target := "dev", "dev", "preview"
	if env.String("SPACE_SCHEMA_TARGET") == "production" {
		branch, app, target = "main", "prod", "production"
	}
	endpoint, ok := normalizedSpaceDatabase(env)
	sum := sha256.Sum256([]byte(endpoint))
	token := env.String("TURSO_AUTH_TOKEN")
	t.enabled = (env.String("SPACE_SCHEMA_TARGET") == "preview" || env.String("SPACE_SCHEMA_TARGET") == "production") && ok && env.String("SPACE_SCHEMA_TASK") == "true" && env.String("APP_ENV") == app && env.String("VERCEL_ENV") == target && env.String("VERCEL_GIT_COMMIT_REF") == branch && env.String("RUNTIME_MODE") == "serverless" && env.String("DATABASE_BACKEND") == "turso" && env.String("JOBS_RUNNER_MODE") == "external" && schemaTaskHex(env.String("SPACE_SCHEMA_REVISION"), 40) && schemaTaskHex(env.String("SPACE_SCHEMA_CHALLENGE_HASH"), 64) && env.String("SPACE_SCHEMA_DATABASE_HASH") == hex.EncodeToString(sum[:]) && token != "" && strings.TrimSpace(token) == token && t.expires.After(now()) && t.expires.Before(now().Add(21*time.Minute))
	schema := env.StringOr("APPVIEW_ADDITIVE_SCHEMA", articleFenceSchema)
	if schema != articleFenceSchema && schema != market.SchemaID {
		t.enabled = false
	}
	if target == "production" && !schemaTaskHex(env.String("SPACE_SCHEMA_DEVELOPMENT_REVISION"), 40) {
		t.enabled = false
	}
	return t
}

// SpaceSchemaTaskHandler is never registered by normal serving surfaces. The
// separate task opens only the retained AppView DB, never scheduling or vaults.
func SpaceSchemaTaskHandler(env config.Env) http.Handler {
	return newSpaceSchemaTask(env, time.Now, func(ctx context.Context, initialize bool) error {
		db, err := sqlitedb.OpenTurso(ctx, env.String("TURSO_DATABASE_URL"), env.String("TURSO_AUTH_TOKEN"))
		if err != nil {
			return err
		}
		defer db.Close()
		var base string
		if err = db.Reader().QueryRowContext(ctx, "SELECT version FROM appview_schema_readiness WHERE singleton=1").Scan(&base); err != nil {
			return err
		}
		if base != "appview-turso-v3" {
			return io.ErrUnexpectedEOF
		}
		if !initialize {
			return nil
		}
		if env.String("APPVIEW_ADDITIVE_SCHEMA") == market.SchemaID {
			if err := market.Migrate(ctx, db); err != nil {
				return err
			}
			return market.VerifySchema(ctx, db)
		}
		if err = reader.MigrateSpaces(ctx, db); err != nil {
			return err
		}
		return drafts.MigrateArticleSpaceSchema(ctx, db)
	})
}
func (t *spaceSchemaTask) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	deny := func() { w.WriteHeader(http.StatusNotFound) }
	if !t.enabled || !t.now().Before(t.expires) || r.Method != "POST" || r.URL.Path != spaceSchemaTaskPath || r.URL.RawQuery != "" || r.URL.ForceQuery {
		deny()
		return
	}
	kind, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || kind != "application/json" {
		deny()
		return
	}
	var input struct {
		Action    string `json:"action"`
		Revision  string `json:"revision"`
		Challenge string `json:"challenge"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&input) != nil {
		deny()
		return
	}
	var extra any
	if decoder.Decode(&extra) != io.EOF {
		deny()
		return
	}
	hash := sha256.Sum256([]byte(input.Challenge))
	if input.Revision != t.env.String("SPACE_SCHEMA_REVISION") || !schemaTaskHex(input.Challenge, 64) || subtle.ConstantTimeCompare(hash[:], t.hash) != 1 || (input.Action != "preflight" && input.Action != "initialize") {
		deny()
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if !t.now().Before(t.expires) {
		deny()
		return
	}
	deadline := t.now().Add(4 * time.Minute)
	if t.expires.Before(deadline) {
		deadline = t.expires
	}
	ctx, cancel := context.WithDeadline(r.Context(), deadline)
	defer cancel()
	if t.run(ctx, input.Action == "initialize") != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		_, _ = w.Write([]byte(`{"error":"SpaceSchemaTaskUnavailable"}`))
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"environment": t.env.String("APP_ENV"), "revision": input.Revision, "schema": t.env.StringOr("APPVIEW_ADDITIVE_SCHEMA", articleFenceSchema), "initialized": input.Action == "initialize", "ready": true})
}
func SpaceSchemaTaskMain() {
	env := config.Env{}
	for _, entry := range os.Environ() {
		if key, value, ok := strings.Cut(entry, "="); ok {
			env[key] = value
		}
	}
	if len(os.Args) != 1 {
		os.Exit(1)
	}
	server := &http.Server{Addr: ":" + env.StringOr("PORT", "8081"), Handler: SpaceSchemaTaskHandler(env), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 5 * time.Minute, IdleTimeout: 30 * time.Second, ErrorLog: log.New(io.Discard, "", 0)}
	if server.ListenAndServe() != nil {
		os.Exit(1)
	}
}
