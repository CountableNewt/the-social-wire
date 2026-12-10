package articles

import "testing"

func TestPublisherArticleAliases(t *testing.T) {
	const canonical = "https://journal.example/writing/story"
	const hosted = "https://writer.platform.example/entries/123"
	const alternate = "<head><link rel='ALTERNATE' type='text/html' href='" + hosted + "'></head>"
	const pckt = "<head><link rel='alternate' type='application/json+oembed' href='https://pckt.blog/oembed?url=https%3A%2F%2Fjournal.example%2Fwriting%2Fstory'></head>"
	for _, tc := range []struct {
		name, shared, page string
		want               bool
	}{
		{"publisher names a different host and path", hosted, alternate, true},
		{"tracking on declared alternate", hosted + "?utm_source=feed", alternate, true},
		{"relative publisher alternate", "https://journal.example/old/story", "<head><link rel='alternate' href='../old/story'></head>", true},
		{"tracking parameters and slash", canonical + "/?utm_source=feed&fbclid=abc", "", true},
		{"functional query preserved", canonical + "?article=another&utm_source=feed", "", false},
		{"unrelated host repeats document marker", hosted, "<head></head>", false},
		{"body link cannot authorize alias", hosted, "<head></head><body>" + alternate, false},
		{"rss alternate is not an article", hosted, "<head><link rel='alternate' type='application/rss+xml' href='" + hosted + "'></head>", false},
		{"pckt hosted article", "https://pckt.blog/b/writer/story?utm_medium=social", pckt, true},
		{"pckt wrong article path", "https://pckt.blog/b/writer/different", pckt, false},
		{"pckt provider not declared", "https://pckt.blog/b/writer/story", "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := publisherArticleAlias(canonical, canonical, tc.shared, "/story", []byte(tc.page)); got != tc.want {
				t.Fatalf("publisherArticleAlias = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestRelativeAlternateUsesFinalPublisherPage(t *testing.T) {
	const canonical = "https://journal.example/story"
	page := []byte("<head><link rel='alternate' href='mirror'></head>")
	if !publisherArticleAlias(canonical, "https://journal.example/articles/story", "https://journal.example/articles/mirror", "/story", page) {
		t.Fatal("failed to resolve relative alternate after publisher redirect")
	}
}
