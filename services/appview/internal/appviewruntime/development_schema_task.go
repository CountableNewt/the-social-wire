package appviewruntime

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"log/slog"
	"maps"
	"mime"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/config"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/drafts"
	jobrunner "github.com/CountableNewt/the-social-wire/services/appview/internal/jobs"
)

const developmentSchemaTaskPath = "/_internal/schema-initialize"
const developmentSchemaTaskVersion = "scheduling-turso-v2-calendar-mirrors"
const developmentAppViewDatabase = "https://tsw-dev-appview-libsql-countablenewt.aws-us-west-2.turso.io"
const developmentSchedulingDatabase = "https://tsw-dev-scheduling-libsql-countablenewt.aws-us-west-2.turso.io"
const productionAppViewDatabase = "https://tsw-prod-appview-libsql-countablenewt.aws-us-west-2.turso.io"
const productionSchedulingDatabase = "https://tsw-prod-scheduling-libsql-countablenewt.aws-us-west-2.turso.io"

// schemaTaskProfile binds a task deployment to exactly one environment's
// retained databases, branch and public origin.
type schemaTaskProfile struct {
	flag, appEnv, vercelEnv, branch, origin, appview, scheduling string
}

var schemaTaskProfiles = []schemaTaskProfile{
	{"DEVELOPMENT_SCHEMA_TASK", "dev", "preview", "dev", "https://api.testing.thesocialwire.app", developmentAppViewDatabase, developmentSchedulingDatabase},
	{"PRODUCTION_SCHEMA_TASK", "prod", "production", "main", "https://api.thesocialwire.app", productionAppViewDatabase, productionSchedulingDatabase},
}

// selectedSchemaTaskProfile requires exactly one environment flag.
func selectedSchemaTaskProfile(env config.Env) (schemaTaskProfile, bool) {
	var selected []schemaTaskProfile
	for _, profile := range schemaTaskProfiles {
		if env.String(profile.flag) == "true" {
			selected = append(selected, profile)
		} else if env.String(profile.flag) != "" {
			return schemaTaskProfile{}, false
		}
	}
	if len(selected) != 1 {
		return schemaTaskProfile{}, false
	}
	return selected[0], true
}

type developmentSchemaTask struct {
	env           config.Env
	now           func() time.Time
	initialize    func(context.Context) error
	applied       func(context.Context) (string, error)
	appEnv        string
	revision      string
	expires       time.Time
	challengeHash []byte
	enabled       bool
	mutex         sync.Mutex
	running       bool
	completed     bool
}

// DevelopmentSchemaTaskHandler belongs only to a separate one-off task
// deployment, started manually or by the verified release pipeline. Construction
// and preflight never open hosted databases. Normal API surfaces do not
// register this handler or enable schema initialization.
func DevelopmentSchemaTaskHandler(env config.Env) http.Handler {
	snapshot := maps.Clone(env)
	task := newDevelopmentSchemaTask(snapshot, time.Now, func(ctx context.Context) error {
		// SQL/PDS/token diagnostics must never enter invocation logs or responses.
		return runAll(ctx, []string{"--initialize-only"}, snapshot, slog.New(slog.NewTextHandler(io.Discard, nil)))
	})
	task.applied = func(ctx context.Context) (string, error) {
		core, err := config.LoadCore(snapshot)
		if err != nil {
			return "", err
		}
		db, err := openDatabase(ctx, core)
		if err != nil {
			return "", err
		}
		defer db.Close()
		return AppliedSchemaDigest(ctx, db.Reader())
	}
	return task
}
func newDevelopmentSchemaTask(env config.Env, now func() time.Time, initialize func(context.Context) error) *developmentSchemaTask {
	task := &developmentSchemaTask{env: maps.Clone(env), now: now, initialize: initialize, revision: env.String("SCHEMA_TASK_REVISION")}
	if profile, ok := selectedSchemaTaskProfile(env); ok {
		task.appEnv = profile.appEnv
	}
	task.challengeHash, _ = hex.DecodeString(env.String("SCHEMA_TASK_CHALLENGE_HASH"))
	task.expires, _ = time.Parse(time.RFC3339Nano, env.String("SCHEMA_TASK_EXPIRES_AT"))
	task.enabled = validSchemaTaskEnvironment(task.env) && hexString(task.revision, 40) && hexString(env.String("SCHEMA_TASK_CHALLENGE_HASH"), 64) && task.expires.After(now()) && !task.expires.After(now().Add(20*time.Minute))
	return task
}
func hexString(value string, length int) bool {
	if len(value) != length || strings.ToLower(value) != value {
		return false
	}
	_, err := hex.DecodeString(value)
	return err == nil
}
func validSchemaTaskEnvironment(env config.Env) bool {
	profile, ok := selectedSchemaTaskProfile(env)
	if !ok {
		return false
	}
	for key, want := range map[string]string{"APP_ENV": profile.appEnv, "VERCEL_ENV": profile.vercelEnv, "VERCEL_GIT_COMMIT_REF": profile.branch, "DATABASE_BACKEND": "turso", "RUNTIME_MODE": "serverless", "JOBS_RUNNER_MODE": "external", "SCHEDULING_PUBLIC_ORIGIN": profile.origin} {
		if env.String(key) != want {
			return false
		}
	}
	core, err := config.LoadCore(env)
	if err != nil || core.TursoDatabaseURL != profile.appview || core.SchedulingTursoDatabaseURL != profile.scheduling {
		return false
	}
	if _, err := serverlessRuntime(env, core, jobrunner.External); err != nil {
		return false
	}
	key, err := base64.StdEncoding.DecodeString(env.String("SCHEDULING_STORAGE_KEY"))
	if err != nil || len(key) != 32 {
		return false
	}
	// This constructor validates object-store credentials and the existing vault
	// key locally; it does not access the DB or send an object-store request.
	if _, err := drafts.FromEnvironment(nil, env); err != nil {
		return false
	}
	discovery := env.StringOr("PUBLIC_CONTENT_DISCOVERY_MODE", "microcosm")
	return discovery == "microcosm" || discovery == "off"
}
func (task *developmentSchemaTask) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	deny := func() { w.WriteHeader(http.StatusNotFound) }
	if !task.enabled || !task.now().Before(task.expires) || r.URL.Path != developmentSchemaTaskPath || r.URL.RawQuery != "" || r.URL.ForceQuery || r.Method != http.MethodPost {
		deny()
		return
	}
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/json" {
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
	if input.Revision != task.revision || !hexString(input.Challenge, 64) || subtle.ConstantTimeCompare(hash[:], task.challengeHash) != 1 || (input.Action != "preflight" && input.Action != "initialize") {
		deny()
		return
	}
	// Recheck expiry after reading the bounded body, before any side effect.
	if !task.now().Before(task.expires) {
		deny()
		return
	}
	respond := func(status int, value any) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(value)
	}
	success := func(initialized bool) {
		result := map[string]any{"environment": task.appEnv, "revision": task.revision, "schema": developmentSchemaTaskVersion}
		// The fingerprint comes from throwaway local databases, never the hosted store.
		if digest, err := ExpectedSchemaDigest(r.Context()); err == nil {
			result["digest"] = digest
		}
		if initialized {
			result["initialized"] = true
			if task.applied != nil {
				if applied, err := task.applied(r.Context()); err == nil && applied != "" {
					result["appliedDigest"] = applied
				}
			}
		} else {
			result["ready"] = true
		}
		respond(http.StatusOK, result)
	}
	if input.Action == "preflight" {
		success(false)
		return
	}
	task.mutex.Lock()
	if task.completed {
		task.mutex.Unlock()
		success(true)
		return
	}
	if task.running {
		task.mutex.Unlock()
		respond(http.StatusConflict, map[string]string{"error": "InitializationInProgress"})
		return
	}
	task.running = true
	task.mutex.Unlock()
	defer func() { task.mutex.Lock(); task.running = false; task.mutex.Unlock() }()
	ctx, cancel := context.WithDeadline(r.Context(), minTime(task.expires, task.now().Add(4*time.Minute)))
	defer cancel()
	if task.initialize(ctx) != nil {
		respond(http.StatusInternalServerError, map[string]string{"error": "InitializationUnavailable"})
		return
	}
	task.mutex.Lock()
	task.completed = true
	task.mutex.Unlock()
	success(true)
}
func minTime(a, b time.Time) time.Time {
	if a.Before(b) {
		return a
	}
	return b
}

// DevelopmentSchemaTaskMain starts only the dedicated challenge-protected task
// listener. Runtime secrets come exclusively from process environment, never a
// local dotenv file. No initialization occurs until a valid initialize POST.
func DevelopmentSchemaTaskMain() {
	env := config.Env{}
	for _, entry := range os.Environ() {
		if key, value, ok := strings.Cut(entry, "="); ok {
			env[key] = value
		}
	}
	port := env.StringOr("PORT", "8081")
	parsed, err := strconv.Atoi(port)
	if err != nil || parsed < 1 || parsed > 65535 || len(os.Args) != 1 {
		os.Exit(1)
	}
	server := &http.Server{Addr: net.JoinHostPort("0.0.0.0", port), Handler: DevelopmentSchemaTaskHandler(env), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 5 * time.Minute, IdleTimeout: 30 * time.Second, ErrorLog: slog.NewLogLogger(slog.NewTextHandler(io.Discard, nil), slog.LevelError)}
	if server.ListenAndServe() != nil {
		os.Exit(1)
	}
}
