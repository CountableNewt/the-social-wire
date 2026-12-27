import Foundation
import Testing
@testable import SocialWire

@Suite("Podcast OPML")
struct PodcastOPMLTests {
    @Test("Private duplicate markers win, and query credentials stay private")
    func privacy() throws {
        let xml = """
        <opml version="2.0"><body>
          <outline text="A" xmlUrl="http://pod.example/feed"/>
          <outline text="A" xmlUrl="https://pod.example/feed" private="true"/>
          <outline text="B" xmlUrl="https://pod.example/b?token=personal"/>
          <outline text="C" xmlUrl="https://pod.example/c?format=rss"/>
          <outline text="D" xmlUrl="https://pod.example/d?listener=personal"/>
          <outline xmlUrl="file:///tmp/feed"/>
        </body></opml>
        """
        let review = try PodcastOPML.parse(Data(xml.utf8))
        #expect(review.feeds.count == 4)
        #expect(review.duplicates == 1)
        #expect(review.unsupported == 1)
        #expect(review.feeds.map(\.isPrivate) == [true, true, false, true])
        #expect(review.feeds.first?.url == "https://pod.example/feed")
    }

    @Test("Export excludes private feeds by default and preserves XML escaping")
    func roundTrip() throws {
        let feeds = [
            PodcastOPMLFeed(url: "https://pod.example/feed?format=rss&feed=xml", title: "News & <Culture> \"Today\"", isPrivate: false),
            PodcastOPMLFeed(url: "https://pod.example/private?token=personal", title: "Supporters", isPrivate: true)
        ]
        let publicXML = PodcastOPML.xml(feeds)
        #expect(!String(decoding: publicXML, as: UTF8.self).contains("personal"))
        #expect(try PodcastOPML.parse(publicXML).feeds == [feeds[0]])
        #expect(try PodcastOPML.parse(PodcastOPML.xml(feeds, includePrivate: true)).feeds == feeds)
    }

    @Test("Malformed, oversized and entity-bearing files are rejected")
    func invalidFiles() {
        for xml in [
            "<opml><body><outline",
            "<opml><outline xmlUrl=\"https://pod.example/feed\"/></opml>",
            "<not-opml><outline xmlUrl=\"https://pod.example/feed\"/></not-opml>",
            "<!DOCTYPE opml [<!ENTITY secret \"content\">]><opml><body><outline text=\"&secret;\" xmlUrl=\"https://pod.example/feed\"/></body></opml>"
        ] {
            #expect(throws: (any Error).self) { try PodcastOPML.parse(Data(xml.utf8)) }
        }
        #expect(throws: OPMLParserError.fileTooLarge) {
            try PodcastOPML.parse(Data(repeating: 32, count: PodcastOPML.maximumBytes + 1))
        }
    }

    @Test("Exports retain private classification across duplicates and exclude non-RSS shows")
    func subscriptionExport() {
        func subscription(_ feed: String, privateFeed: Bool) -> PodcastSubscription {
            PodcastSubscription(kind: privateFeed ? "private" : "public", showId: "show",
                feedUrl: feed, title: "Show", artworkUrl: nil, createdAt: "")
        }
        let feeds = PodcastOPML.exportFeeds([
            subscription("https://pod.example/feed", privateFeed: false),
            subscription("https://pod.example/feed", privateFeed: true),
            subscription("at://did:plc:show/app.podcast.show/main", privateFeed: false)
        ])
        #expect(feeds.count == 1)
        #expect(feeds.first?.isPrivate == true)
    }
}
