package appviewruntime

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"sync"
	"syscall"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/analytics"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/config"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/drafts"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/ingest"
	jobrunner "github.com/CountableNewt/the-social-wire/services/appview/internal/jobs"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/market"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/operations"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/podcasts"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/publications"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reader"
	scheduler "github.com/CountableNewt/the-social-wire/services/appview/internal/scheduling/backend"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/syncapi"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

// Main starts the selected API surface with shared signal and configuration handling.
func Main(surface Surface) {
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	logger := slog.New(slog.NewJSONHandler(os.Stderr, nil))
	if err := runSurface(ctx, surface, os.Args[1:], config.Load(), logger); err != nil {
		logger.Error("AppView stopped", "error", err)
		os.Exit(1)
	}
}

func runAll(ctx context.Context, args []string, env config.Env, logger *slog.Logger) error {
	if len(args) > 0 && args[0] == "serve" {
		args = args[1:]
	}
	opts := flag.NewFlagSet("AppView", flag.ContinueOnError)
	initializeOnly := opts.Bool("initialize-only", false, "initialize database schemas and exit")
	port := opts.String("port", "", "override the HTTP port")
	host := opts.String("hostname", "", "override the HTTP bind address")
	if err := opts.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return nil
		}
		return err
	}
	if opts.NArg() != 0 {
		return errors.New("unexpected AppView argument")
	}
	if *port != "" {
		env["PORT"] = *port
	}
	if *host != "" {
		env["BIND_HOST"] = *host
	}
	core, err := config.LoadCore(env)
	if err != nil {
		return err
	}
	runnerMode, err := jobrunner.ParseMode(env.String("JOBS_RUNNER_MODE"))
	if err != nil {
		return err
	}
	if runnerMode == jobrunner.External && !jobrunner.ValidSecret(env.String("JOBS_SECRET")) {
		return errors.New("external job runner requires JOBS_SECRET")
	}
	serverless, err := serverlessRuntime(env, core, runnerMode)
	if err != nil {
		return err
	}
	discoveryMode := env.StringOr("PUBLIC_CONTENT_DISCOVERY_MODE", "microcosm")
	if discoveryMode != "microcosm" && discoveryMode != "off" {
		return errors.New("PUBLIC_CONTENT_DISCOVERY_MODE must be microcosm or off")
	}
	environment, err := operations.RequireEnvironment(env)
	if err != nil {
		return err
	}
	var db *sqlitedb.DB
	err = startupStage(logger, All, "appview-open", func() error {
		var err error
		db, err = openDatabase(ctx, core)
		return err
	})
	if err != nil {
		return err
	}
	defer db.Close()
	var draftService *drafts.Service
	err = startupStage(logger, All, "draft-storage", func() error {
		var err error
		draftService, err = drafts.FromEnvironment(db, env)
		return err
	})
	if err != nil {
		return fmt.Errorf("configure draft storage: %w", err)
	}
	if db.IsRemote() && !*initializeOnly {
		if err := startupStage(logger, All, "appview-schema", func() error {
			return verifyRuntimeSchema(ctx, db, draftService != nil)
		}); err != nil {
			return err
		}
	} else {
		if db.IsRemote() {
			if err := invalidateRuntimeSchema(ctx, db); err != nil {
				return err
			}
		}
		if err := initialize(ctx, db, draftService != nil); err != nil {
			return err
		}
	}
	client := publicHTTPClient()
	defer client.CloseIdleConnections()
	var schedulingService *scheduler.Service
	err = startupStage(logger, All, "scheduling-open", func() error {
		var err error
		schedulingService, err = scheduler.Open(ctx, core, env, client, logger, *initializeOnly)
		return err
	})
	if err != nil {
		return fmt.Errorf("initialize embedded scheduling: %w", err)
	}
	if schedulingService != nil {
		defer schedulingService.Close()
	}
	if *initializeOnly {
		if db.IsRemote() {
			if err := markRuntimeSchema(ctx, db, draftService != nil); err != nil {
				return err
			}
		}
		logger.Info("Standalone database schemas initialized")
		return nil
	}

	ops := operations.LoadConfiguration(env)
	store := operations.NewStore(db, environment, logger)
	var telemetry *operations.TelemetryBuffer
	if ops.Enabled {
		telemetry = operations.NewTelemetryBuffer(store, logger)
	}
	repo := atproto.NewRepoClient(client, core.PLCURL, logger)
	contentStore := thinstore.SQLiteIngestStore{DB: db}
	retention := configuredSeconds(env, "THIN_APPVIEW_CONTENT_TTL_SECONDS", 30*24*time.Hour)
	rssLimit, _ := strconv.Atoi(env.String("THIN_APPVIEW_MAX_RSS_ITEMS_PER_FEED"))
	ingestion := &ingest.Service{Repo: repo, Store: contentStore, ContentRetention: retention, MaximumRSSItems: rssLimit, HistoryDB: db}
	entryVerifier := ingest.NewEntryVerifier(db, core.PLCURL, retention)
	var discovery *ingest.Microcosm
	if discoveryMode == "off" {
		ingestion.AuthorPDS = repo.Resolver()
	} else {
		discovery = ingest.NewMicrocosm(client, contentStore, db)
	}
	analyticsStore := analytics.NewStore(db, core.GatewayAppViewInternalSecret)
	podcastCatalog := podcastService(ctx, env, db, repo, logger)
	maintenance, err := newMaintenanceRunner(db, env.String("JOBS_SECRET"), schedulingService, draftService, discovery, maintenanceOptions{ingestion: ingestion, analytics: analyticsStore, podcasts: podcastCatalog, environment: environment, env: env, recovery: reader.NewRecoveryWorker(db, repo).RunOnce})
	if err != nil {
		return err
	}
	background, stop := context.WithCancel(ctx)
	var jobs sync.WaitGroup
	defer func() {
		stop()
		jobs.Wait()
	}()
	handler, err := buildRouter(core, env, runtimeServices{
		db: db, repo: repo, operations: ops, telemetry: telemetry,
		enroll:        enrollment(db, ingestion, discovery),
		readerOptions: reader.Options{DurableRecovery: serverless, Bootstrap: bootstrapDiscovery(background, discovery, logger), VerifyEntry: entryVerifier.Verify, PrepareRefresh: ingestion.PrepareRSSRefresh, RefreshScope: refreshScope(ingestion, discovery)},
		drafts:        draftService, analytics: analyticsStore, scheduling: schedulingService,
		context: background, logger: logger, maintenance: maintenance, serverless: serverless, podcasts: podcastCatalog,
	})
	if err != nil {
		return err
	}
	addr := net.JoinHostPort(core.ListenHost, strconv.Itoa(core.ListenPort))
	listener, err := net.Listen("tcp", addr)
	if err != nil {
		return err
	}

	if runnerMode == jobrunner.Internal {
		if schedulingService != nil {
			jobs.Go(func() { runMaintenance(background, maintenance, "scheduling", 30*time.Second, true, logger) })
		}
		if draftService != nil {
			jobs.Go(func() { runMaintenance(background, maintenance, "drafts-cleanup", 15*time.Minute, false, logger) })
		}
		if discovery != nil {
			jobs.Go(func() { runMaintenance(background, maintenance, "discovery", time.Second, true, logger) })
		}
		jobs.Go(func() { runMaintenance(background, maintenance, "ttl-cleanup", time.Hour, true, logger) })
		jobs.Go(func() { runMaintenance(background, maintenance, "read-state-recovery", time.Second, true, logger) })
		jobs.Go(func() { runMaintenance(background, maintenance, "analytics-cleanup", 24*time.Hour, true, logger) })
		if _, supplied := env.Optional("THIN_APPVIEW_RSS_FEED_POLL_ENABLED"); !supplied || env.Truthy("THIN_APPVIEW_RSS_FEED_POLL_ENABLED") {
			jobs.Go(func() {
				runMaintenance(background, maintenance, "rss-poll", configuredSeconds(env, "THIN_APPVIEW_RSS_FEED_POLL_INTERVAL_SECONDS", 30*time.Minute), true, logger)
			})
		}
		if ingestion.AuthorPDS != nil {
			jobs.Go(func() { runMaintenance(background, maintenance, "author-history", time.Second, true, logger) })
		}
		if podcastCatalog != nil {
			jobs.Go(func() { runMaintenance(background, maintenance, "podcast-poll", 30*time.Minute, false, logger) })
		}
	}
	if telemetry != nil && !serverless {
		jobs.Go(func() { telemetry.Run(background) })
		if runnerMode == jobrunner.Internal {
			heartbeat := operations.NewHeartbeatJob(store, "appview", environment, ops.InstanceID, dependencyProbe(db), telemetry, logger)
			jobs.Go(func() { heartbeat.Run(background) })
		}
	}

	server := &http.Server{
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       90 * time.Second,
	}
	logger.Info("Starting Social Wire AppView", "environment", environment, "address", listener.Addr())
	return serve(ctx, server, listener)
}

func initialize(ctx context.Context, db *sqlitedb.DB, draftsEnabled bool) error {
	if err := thinstore.Migrate(ctx, db); err != nil {
		return fmt.Errorf("initialize reader schema: %w", err)
	}
	if err := ingest.MigrateAuthorHistoryQueue(ctx, db); err != nil {
		return fmt.Errorf("initialize author history queue: %w", err)
	}
	if err := ingest.MigrateDiscoveryQueue(ctx, db); err != nil {
		return fmt.Errorf("initialize discovery queue: %w", err)
	}
	if err := jobrunner.Migrate(ctx, db); err != nil {
		return fmt.Errorf("initialize maintenance leases: %w", err)
	}
	if err := publications.Migrate(ctx, db); err != nil {
		return fmt.Errorf("initialize publication schema: %w", err)
	}
	if err := reader.Migrate(ctx, db); err != nil {
		return fmt.Errorf("initialize read-state schema: %w", err)
	}
	if err := operations.Migrate(ctx, db); err != nil {
		return fmt.Errorf("initialize operations schema: %w", err)
	}
	if err := syncapi.Migrate(ctx, db); err != nil {
		return fmt.Errorf("initialize PDS cache schema: %w", err)
	}
	if err := analytics.Migrate(ctx, db); err != nil {
		return fmt.Errorf("initialize analytics schema: %w", err)
	}
	if err := market.Migrate(ctx, db); err != nil {
		return fmt.Errorf("initialize market data cache: %w", err)
	}
	if err := podcasts.Migrate(ctx, db); err != nil {
		return fmt.Errorf("initialize podcast catalog: %w", err)
	}
	if draftsEnabled {
		if err := drafts.Migrate(ctx, db); err != nil {
			return fmt.Errorf("initialize draft schema: %w", err)
		}
	}
	if err := sqlitedb.VerifyPortableSchema(ctx, db.Reader()); err != nil {
		return fmt.Errorf("verify portable schema: %w", err)
	}
	return nil
}

func serve(ctx context.Context, server *http.Server, listener net.Listener) error {
	done := make(chan error, 1)
	go func() { done <- server.Serve(listener) }()
	select {
	case err := <-done:
		return err
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := server.Shutdown(shutdown); err != nil {
			_ = server.Close()
			<-done
			return err
		}
		err := <-done
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	}
}

func dependencyProbe(db *sqlitedb.DB) operations.DependencyProbe {
	return func(ctx context.Context) (operations.ProbeResult, error) {
		if err := db.Ping(ctx); err != nil {
			return operations.ProbeResult{}, err
		}
		now := time.Now()
		return operations.ProbeResult{
			Liveness:     operations.Healthy,
			Readiness:    operations.Healthy,
			Freshness:    operations.Unknown,
			Completeness: operations.Unknown,
			DependencyState: map[string]string{
				"appview_database":        "ready",
				"projection_freshness":    "unmeasured",
				"projection_completeness": "unknown",
			},
			RequiredDependencyKeys: map[string]struct{}{"appview_database": {}},
			ObservedAt:             now,
			ValidUntil:             now.Add(30 * time.Second),
		}, nil
	}
}
