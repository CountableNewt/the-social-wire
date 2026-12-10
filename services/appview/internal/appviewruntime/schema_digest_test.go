package appviewruntime

import (
	"encoding/json"
	"net/http/httptest"
	"regexp"
	"testing"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

func TestExpectedSchemaDigestIsStableAndFingerprintsBothStores(t *testing.T) {
	first, err := computeExpectedSchemaDigest(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	second, err := computeExpectedSchemaDigest(t.Context())
	if err != nil || first != second || !regexp.MustCompile(`^[a-f0-9]{64}$`).MatchString(first) {
		t.Fatalf("fingerprint must be a stable SHA-256: %q %q %v", first, second, err)
	}
}

func TestRemoteInitializationRecordsTheFingerprintServedBySchemaz(t *testing.T) {
	db, err := sqlitedb.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	router := httpx.NewRouter()
	router.Get("/schemaz", schemaDigestHandler(db))
	read := func() any {
		response := httptest.NewRecorder()
		router.ServeHTTP(response, httptest.NewRequest("GET", "/schemaz", nil))
		var body map[string]any
		if response.Code != 200 || json.Unmarshal(response.Body.Bytes(), &body) != nil || response.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("unexpected schemaz response %d %s", response.Code, response.Body)
		}
		return body["digest"]
	}
	if read() != nil {
		t.Fatal("a database without a recorded fingerprint must report null")
	}
	if err := initialize(t.Context(), db, true); err != nil {
		t.Fatal(err)
	}
	if err := markRuntimeSchema(t.Context(), db, false); err != nil {
		t.Fatal(err)
	}
	if read() != nil {
		t.Fatal("drafts-disabled initialization must not certify the full fingerprint")
	}
	if err := markRuntimeSchema(t.Context(), db, true); err != nil {
		t.Fatal(err)
	}
	expected, err := ExpectedSchemaDigest(t.Context())
	if err != nil || read() != expected {
		t.Fatalf("recorded fingerprint must match the binary: %v", err)
	}
	// Bookkeeping tables written after initialization do not change the fingerprint.
	again, err := computeExpectedSchemaDigest(t.Context())
	if err != nil || again != expected {
		t.Fatal("bookkeeping must be excluded from the fingerprint")
	}
}
