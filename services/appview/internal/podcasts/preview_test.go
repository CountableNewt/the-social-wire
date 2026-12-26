package podcasts

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
)

func TestPreviewPublicFeedPagination(t *testing.T) {
	show, episodes, err := ParseRSS([]byte(fixtureFeed), "https://feeds.example/show")
	if err != nil {
		t.Fatal(err)
	}
	all := []Episode{episodes[0], episodes[0]}
	for i := 0; i < firstPageSize; i++ {
		item := episodes[1]
		item.ID = fmt.Sprintf("episode:%03d", i)
		all = append(all, item)
	}
	page, err := previewPage(resolveResult{Show: show, Episodes: append([]Episode(nil), all...)}, "")
	if err != nil || len(page.Episodes) != firstPageSize || page.Cursor == nil || page.Show.ID != show.ID || page.Episodes[0].Title != "Episode Two" {
		t.Fatalf("unexpected preview: %v", err)
	}
	next, err := previewPage(resolveResult{Show: show, Episodes: all}, *page.Cursor)
	if err != nil || next.Cursor != nil || len(next.Episodes) != 1 || next.Episodes[0].ID != episodes[0].ID {
		t.Fatalf("unexpected continuation: %v", err)
	}
	if _, err = previewPage(resolveResult{}, "rss:missing"); err == nil {
		t.Fatal("accepted unknown cursor")
	}
}

func TestPreviewRejectsPrivateAndProtocolSources(t *testing.T) {
	_, router := newTestService(t)
	body := call(t, router, "did:plc:viewer", http.MethodPost, "resolveShow", `{"preview":true,"url":"https://feeds.example/show?token=secret"}`, 400)
	if !strings.Contains(body, "PrivateFeed") {
		t.Fatal(body)
	}
	call(t, router, "did:plc:viewer", http.MethodPost, "resolveShow", `{"preview":true,"url":"did:plc:other"}`, 400)
	call(t, router, "did:plc:viewer", http.MethodPost, "resolveShow", `{"cursor":"rss:missing","url":"https://feeds.example/show"}`, 400)
}
