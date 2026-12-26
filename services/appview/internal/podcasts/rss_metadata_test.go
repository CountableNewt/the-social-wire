package podcasts

import (
	"encoding/json"
	"net/url"
	"strings"
	"testing"
)

func TestRSSCreditsAndChapterArtInPrivateFeed(t *testing.T) {
	const feedURL = "https://feeds.example/show/feed.xml?token=private-key"
	const feed = `<rss><channel><title>Show</title>
		<itunes:author>Studio</itunes:author><itunes:summary>About this show</itunes:summary>
		<podcast:person role="guest">Guest</podcast:person>
		<item><itunes:author>Contributor</itunes:author>
			<description>Excerpt</description><content:encoded><![CDATA[<p>Full show notes</p>]]></content:encoded>
			<enclosure url="https://cdn.example/audio.mp3" type="audio/mpeg"/>
			<podcast:chapters url="chapters.json"/>
			<psc:chapters><psc:chapter start="01:20.5" title="Second" image="/art.jpg"/>
				<psc:chapter start="0" img="first.jpg"/><psc:chapter start="" title="Invalid"/>
			</psc:chapters>
		</item>
	</channel></rss>`
	show, episodes, err := ParseRSS([]byte(feed), feedURL)
	if err != nil || len(episodes) != 1 {
		t.Fatalf("invalid result: %v, %d episodes", err, len(episodes))
	}
	result := resolveResult{Show: show, Episodes: episodes}
	privatize("did:plc:viewer", feedURL, &result)
	if len(result.Show.Hosts) != 1 || result.Show.Hosts[0].Name != "Studio" || stringPtr(result.Show.Hosts[0].Role) != "author" ||
		stringPtr(result.Show.Description) != "About this show" {
		t.Fatalf("unexpected credits: %+v", result.Show)
	}
	episode := result.Episodes[0]
	if stringPtr(episode.Description) != "<p>Full show notes</p>" || stringPtr(episode.ChapterSourceURL) != "https://feeds.example/show/chapters.json" {
		t.Fatalf("missing show notes or chapter source: %+v", episode)
	}
	if len(episode.Chapters) != 2 || episode.Chapters[0].Title != "Chapter" || stringPtr(episode.Chapters[0].ArtworkURL) != "https://feeds.example/show/first.jpg" ||
		episode.Chapters[1].StartSeconds != 80.5 || stringPtr(episode.Chapters[1].ArtworkURL) != "https://feeds.example/art.jpg" {
		t.Fatalf("unexpected chapters: %+v", episode.Chapters)
	}
	data, err := json.Marshal(result)
	if err != nil || strings.Contains(string(data), "private-key") {
		t.Fatal("private feed query must not appear in metadata")
	}
}

func TestPodcastCreditPriority(t *testing.T) {
	for _, tc := range []struct{ xml, name, role string }{
		{`<rss><channel><itunes:author>Company</itunes:author><podcast:person role="co-host">Ada</podcast:person></channel></rss>`, "Ada", "co-host"},
		{`<rss><channel><dc:creator>Producer</dc:creator></channel></rss>`, "Producer", "author"},
		{`<feed><author><name>Ada</name><email>hidden@example.com</email></author></feed>`, "Ada", "author"},
	} {
		show, _, err := ParseRSS([]byte(tc.xml), "https://feeds.example/a.xml")
		if err != nil || len(show.Hosts) != 1 || show.Hosts[0].Name != tc.name || stringPtr(show.Hosts[0].Role) != tc.role {
			t.Errorf("unexpected credits for %s: %+v (%v)", tc.xml, show.Hosts, err)
		}
	}
}

func TestChapterDocumentResolvesArtWithoutInheritingCredentials(t *testing.T) {
	base, _ := url.Parse("https://cdn.example/chapters/list.json?token=secret")
	chapters := parseChapterDocument([]byte(`{"chapters":[
		{"startTime":0, "img":"images/cover.jpg", "url":"../notes"},
		{"startTime":10, "imageUrl":"https://cdn.example/b.jpg"},
		{"startTime":20, "img":"javascript:alert(1)", "url":"#only-fragment"},
		{"startTime":30, "toc":false},
		{"startTime":40}
	]}`), pointer(40.0), base)
	if len(chapters) != 3 || stringPtr(chapters[0].ArtworkURL) != "https://cdn.example/chapters/images/cover.jpg" ||
		stringPtr(chapters[0].URL) != "https://cdn.example/notes" || stringPtr(chapters[1].ArtworkURL) != "https://cdn.example/b.jpg" ||
		chapters[2].ArtworkURL != nil || chapters[2].URL != nil {
		t.Fatalf("unexpected chapters: %+v", chapters)
	}
}
