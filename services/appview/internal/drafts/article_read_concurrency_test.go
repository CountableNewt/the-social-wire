package drafts

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

func TestArticleReadsDuringOwnerLease(t *testing.T) {
	db, err := sqlitedb.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	service, err := newService(db, make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	router := httpx.NewRouter()
	service.Register(router.Group())
	const owner = "did:plc:viewer"
	const id = "00000000-0000-0000-0000-000000000001"
	const payload = `{"expectedRevision":0,"mutationId":"00000000-0000-0000-0000-000000000002","attachments":[],"draft":{"id":"` + id + `","title":"Draft","markdown":"Hello","excerpt":"","path":"","tags":[],"publicationUri":"","createdAt":"2026-11-20T00:00:00Z","updatedAt":"2026-11-20T00:00:00Z","assets":[]}}`
	call := func(method, route, viewer, body string, status int) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, "/xrpc/app.thesocialwire.articleDraft."+route, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req = req.WithContext(reqctx.WithAuth(req.Context(), &reqctx.Auth{DID: viewer}))
		response := httptest.NewRecorder()
		router.ServeHTTP(response, req)
		if response.Code != status {
			t.Fatalf("%s %s: got %d want %d (%s)", method, route, response.Code, status, response.Body.String())
		}
		return response
	}
	call(http.MethodPost, "put", owner, payload, http.StatusOK)
	_, release, err := service.acquire(t.Context(), owner)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(release)

	response := call(http.MethodGet, "get?draftId="+id, owner, "", http.StatusOK)
	var document articleDocument
	if err := json.Unmarshal(response.Body.Bytes(), &document); err != nil || document.ID != id || document.Revision != 1 || document.Deleted {
		t.Fatalf("unexpected draft during owner lease: %s (%v)", response.Body.String(), err)
	}
	response = call(http.MethodGet, "list", owner, "", http.StatusOK)
	var page struct {
		Drafts []articleDocument `json:"drafts"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &page); err != nil || len(page.Drafts) != 1 || page.Drafts[0].ID != id {
		t.Fatalf("unexpected draft list during owner lease: %s (%v)", response.Body.String(), err)
	}
	call(http.MethodGet, "get?draftId="+id, "did:plc:other", "", http.StatusNotFound)
	call(http.MethodGet, "list", "", "", http.StatusUnauthorized)
	call(http.MethodPost, "put", owner, payload, http.StatusServiceUnavailable)
	const deletion = `{"draftId":"` + id + `","expectedRevision":1,"mutationId":"00000000-0000-0000-0000-000000000003"}`
	call(http.MethodPost, "delete", owner, deletion, http.StatusServiceUnavailable)
	// Rejected mutations leave the existing draft intact.
	call(http.MethodGet, "get?draftId="+id, owner, "", http.StatusOK)
	release()
	call(http.MethodPost, "delete", owner, deletion, http.StatusOK)
}
