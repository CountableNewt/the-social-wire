package syncapi

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

func TestPreferencesCacheIsScopedAndCanBeRefreshed(t *testing.T) {
	db, err := sqlitedb.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	const alice = "did:plc:alice"
	const bob = "did:plc:bob"
	calls := map[string]int{}
	s := service{db: db, read: func(_ context.Context, did, _, _ string) (snapshot, error) {
		calls[did]++
		if did == bob {
			return snapshot{}, nil
		}
		return parseSnapshot([]byte(`{"cid":"fixture-cid","value":{"automaticallyMarkAsRead":true}}`), time.Time{})
	}}
	request := func(did, query, etag string, want int) map[string]json.RawMessage {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/v1/sync/preferences"+query, nil)
		if did != "" {
			req = req.WithContext(reqctx.WithAuth(req.Context(), &reqctx.Auth{DID: did}))
		}
		req.Header.Set("If-None-Match", etag)
		w := httptest.NewRecorder()
		if err := s.preferences(w, req); err != nil {
			httpx.WriteError(w, err)
		}
		if w.Code != want {
			t.Fatalf("preferences %d want %d: %s", w.Code, want, w.Body.String())
		}
		result := map[string]json.RawMessage{}
		if want == http.StatusOK {
			if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
		}
		return result
	}
	request("", "", "", http.StatusUnauthorized)
	if result := request(alice, "", "", http.StatusOK); string(result["revision"]) != `"fixture-cid"` {
		t.Fatalf("unexpected preference revision %s", result["revision"])
	}
	request(alice, "", `"fixture-cid"`, http.StatusNotModified)
	if calls[alice] != 1 {
		t.Fatalf("conditional GET fetched upstream again: %d", calls[alice])
	}
	if result := request(bob, "", "", http.StatusOK); string(result["record"]) != "null" {
		t.Fatalf("unexpected record for other viewer %s", result["record"])
	}
	request(alice, "?fresh=true", "", http.StatusOK)
	if calls[alice] != 2 || calls[bob] != 3 {
		t.Fatalf("unexpected upstream reads %v", calls)
	}
}

func TestLegacyPreferenceFallbackReadsArbitraryPublicKeyOnlyAfterSingletons(t *testing.T) {
	const did = "did:web:reader.test"
	calls := []string{}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		query := r.URL.Query()
		if query.Get("repo") != did {
			t.Error("wrong viewer")
		}
		calls = append(calls, query.Get("collection")+"/"+query.Get("rkey"))
		if query.Get("rkey") == "self" {
			w.WriteHeader(400)
			fmt.Fprint(w, `{"error":"RecordNotFound"}`)
			return
		}
		if r.URL.Path != "/xrpc/com.atproto.repo.listRecords" || query.Get("limit") != "1" {
			t.Error("unbounded legacy lookup")
		}
		fmt.Fprint(w, `{"records":[{"uri":"at://did:web:reader.test/com.thesocialwire.preferences/legacy-key","cid":"pref-cid","value":{"$type":"com.thesocialwire.preferences","automaticallyMarkAsRead":true}}]}`)
	}))
	defer upstream.Close()
	db, err := sqlitedb.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	s := service{db: db, read: func(ctx context.Context, viewer, collection, key string) (snapshot, error) {
		return fetchPublicSnapshot(ctx, upstream.Client(), upstream.URL, viewer, collection, key)
	}}
	req := httptest.NewRequest(http.MethodGet, "/v1/sync/preferences", nil)
	req = req.WithContext(reqctx.WithAuth(req.Context(), &reqctx.Auth{DID: did}))
	rec := httptest.NewRecorder()
	if err := s.preferences(rec, req); err != nil {
		t.Fatal(err)
	}
	var body struct {
		CID    string
		Record struct{ AutomaticallyMarkAsRead bool }
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || body.CID != "pref-cid" || !body.Record.AutomaticallyMarkAsRead || len(calls) != 3 ||
		calls[0] != atproto.CollectionPreferences+"/self" || calls[1] != atproto.LegacyCollectionPreferences+"/self" || calls[2] != atproto.LegacyCollectionPreferences+"/" {
		t.Fatalf("preferences %+v calls %v err %v", body, calls, err)
	}
}
