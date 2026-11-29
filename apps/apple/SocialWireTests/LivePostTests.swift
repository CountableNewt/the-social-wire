import Foundation
import Testing
@testable import SocialWire

@Suite("Live Posts")
@MainActor
struct LivePostTests {
    @Test("Updates append the event's tags as hashtags, matching web")
    func postTextMatchesWeb() {
        #expect(LivePostClient.postText("Keynote\n\nNew devices announced ", tags: ["wwdc", "#apple", "live blog"])
                == "Keynote\n\nNew devices announced\n\n#wwdc #apple #liveblog")
        #expect(LivePostClient.postText("Only text", tags: []) == "Only text")
    }

    @Test("Strong references hash the exact record that is written")
    func cidIsStableAndContentAddressed() throws {
        let post: [String: JSONValue] = ["$type": .string("app.bsky.feed.post"), "text": .string("Hello"),
                                         "createdAt": .string("2026-11-25T12:00:00.000Z")]
        var edited = post
        edited["text"] = .string("Hello!")
        let cid = try LivePostClient.cid(post)
        #expect(cid == (try LivePostClient.cid(post)))
        #expect(cid != (try LivePostClient.cid(edited)))
        #expect(cid.hasPrefix("bafyrei"))
    }

    @Test("Every open live post is publishable on device, whatever its destination")
    func publishableDestinations() {
        let base: [String: JSONValue] = ["$type": .string("app.thesocialwire.liveEvent"), "title": .string("Event")]
        var bluesky = base; bluesky["destination"] = .string("bluesky")
        var blog = base; blog["destination"] = .string("blog")
        var ended = bluesky; ended["endedAt"] = .string("2026-11-25T12:00:00.000Z")
        #expect(LiveEvent(uri: "at://a/c/1", cid: "c", value: bluesky).isPublishableOnDevice)
        #expect(LiveEvent(uri: "at://a/c/2", cid: "c", value: blog).isPublishableOnDevice)
        #expect(!LiveEvent(uri: "at://a/c/3", cid: "c", value: ended).isPublishableOnDevice)
    }
}
