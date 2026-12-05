package reader

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

func TestAuthenticatedSessionDoesNotReadDatabase(t *testing.T) {
	closed, err := sqlitedb.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	closed.Close()
	for name, db := range map[string]*sqlitedb.DB{"nil": nil, "closed": closed} {
		t.Run(name, func(t *testing.T) {
			router := httpx.NewRouter()
			admitted := false
			group := router.Group(func(next httpx.Handler) httpx.Handler {
				return func(w http.ResponseWriter, r *http.Request) error {
					admitted = true
					return next(w, r)
				}
			})
			Register(group, db, nil, nil, Options{})
			request := httptest.NewRequest(http.MethodGet, "/v1/auth/session", nil)
			request = request.WithContext(reqctx.WithAuth(request.Context(), &reqctx.Auth{DID: testViewer}))
			response := httptest.NewRecorder()
			router.ServeHTTP(response, request)
			var body map[string]string
			if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &body) != nil || len(body) != 1 || body["did"] != testViewer {
				t.Fatalf("session failed: status=%d body=%s", response.Code, response.Body.String())
			}
			if !admitted || response.Header().Get("Cache-Control") != "private, no-store" || response.Header().Get("X-Content-Type-Options") != "nosniff" {
				t.Fatalf("session bypassed admission or cache protection: admitted=%v headers=%v", admitted, response.Header())
			}
		})
	}
}

func TestAuthenticatedSessionRequiresViewer(t *testing.T) {
	router := httpx.NewRouter()
	Register(router.Group(), nil, nil, nil, Options{})
	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/v1/auth/session", nil))
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous session admitted: status=%d body=%s", response.Code, response.Body.String())
	}
}
