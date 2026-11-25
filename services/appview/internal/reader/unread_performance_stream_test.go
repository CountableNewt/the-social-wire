package reader

import (
	"encoding/json"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/publications"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
)

type unreadPoolCheckingWriter struct {
	*httptest.ResponseRecorder
	check func()
}

func (w *unreadPoolCheckingWriter) Write(body []byte) (int, error) {
	w.check()
	return w.ResponseRecorder.Write(body)
}
func (w *unreadPoolCheckingWriter) Flush() { w.check(); w.ResponseRecorder.Flush() }

func TestUnreadPerformanceBootstrapReleasesDatabaseBeforeStreaming(t *testing.T) {
	db := testReaderDB(t)
	seedItems(t, db)
	pub := testPub
	row := publications.Row{PublicationID: pub, AuthorDID: testAuthor, Scope: publications.Scope{AuthorDID: testAuthor, PublicationAtURI: &pub}}
	sidebar := publications.Sidebar{ViewerDID: testViewer, AllRows: []publications.Row{row}, OwnRows: []publications.Row{row}, RefreshedAt: time.Now().UTC().Format(time.RFC3339)}
	body, err := json.Marshal(sidebar)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Writer().Exec(`INSERT INTO sidebar_projection_cache(viewer_did,json_body,cached_at,expires_at) VALUES(?,?,?,?)`, testViewer, string(body), sidebar.RefreshedAt, sidebar.RefreshedAt); err != nil {
		t.Fatal(err)
	}
	writer := &unreadPoolCheckingWriter{ResponseRecorder: httptest.NewRecorder(), check: func() {
		if inUse := db.Reader().Stats().InUse; inUse != 0 {
			t.Fatalf("response write/flush held %d reader connections", inUse)
		}
	}}
	request := httptest.NewRequest("GET", "/v1/appview/bootstrap-stream", nil)
	request = request.WithContext(reqctx.WithAuth(request.Context(), &reqctx.Auth{DID: testViewer}))
	s := service{db: db, publications: publications.New(db, nil)}
	if err := s.bootstrap(writer, request); err != nil {
		t.Fatal(err)
	}
	var kinds []string
	for _, line := range strings.Split(strings.TrimSpace(writer.Body.String()), "\n") {
		var event struct {
			Kind string `json:"kind"`
		}
		if err := json.Unmarshal([]byte(line), &event); err != nil {
			t.Fatal(err)
		}
		kinds = append(kinds, event.Kind)
	}
	want := []string{"sidebarPriority", "unreadCounts", "sidebarFolders", "selectedPublication", "entriesPage", "done"}
	if !reflect.DeepEqual(kinds, want) {
		t.Fatalf("event order=%v want=%v body=%s", kinds, want, writer.Body.String())
	}
}
