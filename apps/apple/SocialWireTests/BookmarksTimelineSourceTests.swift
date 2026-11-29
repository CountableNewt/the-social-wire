import Foundation
import Testing
@testable import SocialWire

@Suite("Social Bookmarks")
struct BookmarksTimelineSourceTests {
    @Test("Bookmark pages become timeline feed items and skip unavailable subjects")
    func reshapesBookmarks() throws {
        let page = Data(#"""
        {"cursor":"next","bookmarks":[
          {"subject":{"uri":"at://did:plc:a/app.bsky.feed.post/1","cid":"c1"},
           "item":{"$type":"app.bsky.feed.defs#postView","uri":"at://did:plc:a/app.bsky.feed.post/1","record":{"text":"Saved"}}},
          {"subject":{"uri":"at://did:plc:b/app.bsky.feed.post/2","cid":"c2"},
           "item":{"$type":"app.bsky.feed.defs#blockedPost","uri":"at://did:plc:b/app.bsky.feed.post/2"}},
          {"subject":{"uri":"at://did:plc:c/app.bsky.feed.post/3","cid":"c3"},
           "item":{"$type":"app.bsky.feed.defs#notFoundPost","uri":"at://did:plc:c/app.bsky.feed.post/3"}}
        ]}
        """#.utf8)
        let object = try #require(try JSONSerialization.jsonObject(with: BookmarksTimelineSource.reshape(page)) as? [String: Any])
        let feed = try #require(object["feed"] as? [[String: Any]])
        #expect(object["cursor"] as? String == "next")
        #expect(object["bookmarks"] == nil)
        #expect(feed.count == 1)
        #expect((feed.first?["post"] as? [String: Any])?["uri"] as? String == "at://did:plc:a/app.bsky.feed.post/1")
    }
}
