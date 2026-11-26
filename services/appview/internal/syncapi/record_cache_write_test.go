package syncapi

import (
	"bytes"
	"context"
	"database/sql"
	"database/sql/driver"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
	turso "turso.tech/database/tursogo-serverless"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

func TestCanonicalPreferencesSurviveOptionalCacheFailure(t *testing.T) {
	db, err := sqlitedb.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	if err = Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	calls := 0
	s := service{db: db, read: func(context.Context, string, string, string) (snapshot, error) {
		calls++
		// Simulate storage becoming unavailable after a successful canonical lookup.
		if err := db.Close(); err != nil {
			t.Fatal(err)
		}
		return parseSnapshot([]byte(`{"cid":"canonical-cid","value":{"automaticallyMarkAsRead":false}}`), time.Time{})
	}}
	r := httptest.NewRequest(http.MethodGet, "/v1/sync/preferences?fresh=true", nil)
	r = r.WithContext(reqctx.WithAuth(r.Context(), &reqctx.Auth{DID: "did:plc:viewer"}))
	w := httptest.NewRecorder()
	if err = s.preferences(w, r); err != nil {
		t.Fatal(err)
	}
	if w.Code != 200 || w.Header().Get("ETag") != `"canonical-cid"` || calls != 1 {
		t.Fatalf("lost canonical response: status=%d calls=%d", w.Code, calls)
	}
	if got := w.Body.String(); !strings.Contains(got, `"revision":"canonical-cid"`) || !strings.Contains(got, `"automaticallyMarkAsRead":false`) {
		t.Fatal("lost authoritative value")
	}
}

type blockingCacheConnector struct{ calls *atomic.Int64 }

func (c blockingCacheConnector) Driver() driver.Driver { return nil }
func (c blockingCacheConnector) Connect(context.Context) (driver.Conn, error) {
	return blockingCacheConnection{c.calls}, nil
}

type blockingCacheConnection struct{ calls *atomic.Int64 }

func (c blockingCacheConnection) Prepare(string) (driver.Stmt, error) {
	return nil, errors.New("unexpected prepare")
}
func (c blockingCacheConnection) Close() error { return nil }
func (c blockingCacheConnection) Begin() (driver.Tx, error) {
	return nil, errors.New("unexpected transaction")
}
func (c blockingCacheConnection) ExecContext(ctx context.Context, _ string, _ []driver.NamedValue) (driver.Result, error) {
	c.calls.Add(1)
	<-ctx.Done()
	return nil, ctx.Err()
}

func TestOptionalCacheWriteHasBoundedCancellationAndNoReplay(t *testing.T) {
	var calls atomic.Int64
	db := sql.OpenDB(blockingCacheConnector{&calls})
	defer db.Close()
	now := time.Now()
	cacheCanonicalSnapshot(t.Context(), db, "did:plc:viewer", "scope", snapshot{Body: []byte(`{}`)}, now, time.Minute)
	elapsed := time.Since(now)
	if calls.Load() != 1 {
		t.Fatalf("cache mutation replayed: %d", calls.Load())
	}
	if elapsed < recordCacheWriteBudget/2 || elapsed > recordCacheWriteBudget+time.Second {
		t.Fatalf("child write budget not enforced: %s", elapsed)
	}
}

func TestOptionalCacheWriteDoesNotExtendParentCancellation(t *testing.T) {
	var calls atomic.Int64
	db := sql.OpenDB(blockingCacheConnector{&calls})
	defer db.Close()
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	cacheCanonicalSnapshot(ctx, db, "did:plc:viewer", "scope", snapshot{}, time.Now(), time.Minute)
	if calls.Load() != 0 {
		t.Fatal("canceled parent started a cache mutation")
	}
}

func TestOptionalCacheBudgetIncludesPoolCheckout(t *testing.T) {
	var calls atomic.Int64
	db := sql.OpenDB(blockingCacheConnector{&calls})
	defer db.Close()
	db.SetMaxOpenConns(1)
	occupied, err := db.Conn(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer occupied.Close()
	start := time.Now()
	cacheCanonicalSnapshot(t.Context(), db, "did:plc:viewer", "scope", snapshot{}, start, time.Minute)
	if elapsed := time.Since(start); elapsed > recordCacheWriteBudget+time.Second {
		t.Fatalf("pool checkout escaped budget: %s", elapsed)
	}
	if calls.Load() != 0 {
		t.Fatal("busy pool started a write")
	}
}

func TestOptionalCachePreservesOwnerAndNewerSnapshot(t *testing.T) {
	db, err := sqlitedb.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err = Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	newer, _ := parseSnapshot([]byte(`{"cid":"newer","value":{"version":2}}`), now)
	older, _ := parseSnapshot([]byte(`{"cid":"older","value":{"version":1}}`), now.Add(-time.Minute))
	for _, owner := range []string{"did:plc:alice", "did:plc:bob"} {
		cacheCanonicalSnapshot(t.Context(), db.Writer(), owner, "scope", newer, now, time.Hour)
	}
	cacheCanonicalSnapshot(t.Context(), db.Writer(), "did:plc:alice", "scope", older, now.Add(-time.Minute), time.Hour)
	for _, owner := range []string{"did:plc:alice", "did:plc:bob"} {
		var cid string
		if err = db.Reader().QueryRowContext(t.Context(), `SELECT cid FROM pds_repo_record_cache WHERE owner_did=? AND scope_key=?`, owner, "scope").Scan(&cid); err != nil {
			t.Fatal(err)
		}
		if cid != "newer" {
			t.Fatal("older refresh replaced newer canonical cache")
		}
	}
}

type cacheRoundTrip func(*http.Request) (*http.Response, error)

func (f cacheRoundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestOfficialRetainedDriverOptionalCacheTimeoutHasNoTransactionOrReplay(t *testing.T) {
	var writes, closes atomic.Int64
	transport := cacheRoundTrip(func(r *http.Request) (*http.Response, error) {
		var request struct {
			Requests []struct {
				Type string `json:"type"`
				SQL  string `json:"sql"`
			} `json:"requests"`
			Batch struct {
				Steps []struct {
					Stmt struct {
						SQL string `json:"sql"`
					} `json:"stmt"`
				} `json:"steps"`
			} `json:"batch"`
		}
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			return nil, err
		}
		if r.URL.Path == "/v3/cursor" {
			if len(request.Batch.Steps) != 2 || !strings.Contains(request.Batch.Steps[0].Stmt.SQL, "INSERT INTO pds_repo_record_cache") {
				t.Error("unexpected SQL or transaction")
			}
			if len(request.Batch.Steps) == 2 && request.Batch.Steps[1].Stmt.SQL != "SELECT 1" {
				t.Error("unexpected extra SQL")
			}
			writes.Add(1)
			<-r.Context().Done()
			return nil, r.Context().Err()
		}
		if r.URL.Path != "/v3/pipeline" {
			t.Error("unexpected endpoint")
		}
		results := []map[string]any{}
		for _, op := range request.Requests {
			if op.Type == "close" {
				closes.Add(1)
			}
			if op.Type != "store_sql" && op.Type != "get_autocommit" && op.Type != "close" {
				t.Errorf("unexpected pipeline operation %s", op.Type)
			}
			if strings.Contains(op.SQL, "BEGIN") || strings.Contains(op.SQL, "ROLLBACK") {
				t.Error("explicit transaction used")
			}
			results = append(results, map[string]any{"type": "ok", "response": map[string]any{"type": op.Type, "is_autocommit": true}})
		}
		body, _ := json.Marshal(map[string]any{"baton": "cache-session", "results": results})
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(bytes.NewReader(body))}, nil
	})
	connector := turso.NewConnector("https://cache-fixture.example", "synthetic-token").WithHTTPClient(&http.Client{Transport: transport}).WithSessionRetention()
	pool := sql.OpenDB(connector)
	defer pool.Close()
	// The fixture answers stream-close immediately. Real cleanup has the driver's
	// separate three-second bound; 500ms is the forward-work budget only.
	start := time.Now()
	cacheCanonicalSnapshot(t.Context(), pool, "did:plc:viewer", "scope", snapshot{Body: []byte(`{}`)}, start, time.Minute)
	if elapsed := time.Since(start); elapsed > recordCacheWriteBudget+time.Second {
		t.Fatalf("remote timeout exceeded cache budget: %s", elapsed)
	}
	if writes.Load() != 1 || closes.Load() != 1 {
		t.Fatalf("unexpected write replay or cleanup count: writes=%d closes=%d", writes.Load(), closes.Load())
	}
}
