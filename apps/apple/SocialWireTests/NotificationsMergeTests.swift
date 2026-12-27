import Foundation
import Testing
@testable import SocialWire

private actor SeenRequestCapture {
    private(set) var body: Data?

    func store(_ body: Data) {
        self.body = body
    }
}

@MainActor
@Suite("Notifications background refresh merge")
struct NotificationsMergeTests {
    private typealias Item = NotificationsModel.NotificationItem

    private func item(_ uri: String, minutesAgo: Double, isRead: Bool = false) -> Item {
        Item(
            uri: uri,
            author: .init(did: "did:plc:author", handle: "author.test", displayName: nil, pronouns: nil, avatar: nil),
            reason: "reply",
            reasonSubject: nil,
            record: .init(text: uri),
            isRead: isRead,
            indexedAt: Date(timeIntervalSince1970: 1_000_000 - minutesAgo * 60)
        )
    }

    @Test("Marking a notification read preserves fractional seconds in the seen timestamp")
    func markReadPreservesMilliseconds() async throws {
        let model = NotificationsModel()
        let capture = SeenRequestCapture()
        let date = try Date("2026-12-10T19:45:12.456Z", strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))

        let succeeded = await model.markRead(through: date) { _, body in
            await capture.store(body)
            return Data()
        }

        #expect(succeeded)
        let body = try #require(await capture.body)
        let json = try #require(JSONSerialization.jsonObject(with: body) as? [String: String])
        #expect(json["seenAt"] == "2026-12-10T19:45:12.456Z")
    }

    @Test("Overlapping pages prepend new rows and keep older loaded rows with their cursor")
    func overlapKeepsTail() {
        let existing = [item("b", minutesAgo: 10), item("c", minutesAgo: 20), item("d", minutesAgo: 30)]
        let fresh = [item("a", minutesAgo: 1), item("b", minutesAgo: 10, isRead: true)]

        let merged = NotificationsModel.mergeLatest(
            existing: existing, existingCursor: "after-d", fresh: fresh, freshCursor: "after-b"
        )

        #expect(merged.notifications.map(\.uri) == ["a", "b", "c", "d"])
        #expect(merged.notifications[1].isRead)
        #expect(merged.cursor == "after-d")
    }

    @Test("A fresh page with no overlap replaces the list, since rows may be missing between them")
    func gapReplaces() {
        let existing = [item("x", minutesAgo: 600)]
        let fresh = [item("a", minutesAgo: 1), item("b", minutesAgo: 2)]

        let merged = NotificationsModel.mergeLatest(
            existing: existing, existingCursor: "after-x", fresh: fresh, freshCursor: "after-b"
        )

        #expect(merged.notifications.map(\.uri) == ["a", "b"])
        #expect(merged.cursor == "after-b")
    }

    @Test("Rows newer than the fresh page's oldest row but missing from it are dropped")
    func dropsRemovedRows() {
        let existing = [item("a", minutesAgo: 1), item("gone", minutesAgo: 2), item("b", minutesAgo: 3)]
        let fresh = [item("a", minutesAgo: 1), item("b", minutesAgo: 3)]

        let merged = NotificationsModel.mergeLatest(
            existing: existing, existingCursor: "old", fresh: fresh, freshCursor: "new"
        )

        #expect(merged.notifications.map(\.uri) == ["a", "b"])
        #expect(merged.cursor == "new")
    }

    @Test("Action post resolves for direct post notifications and hydrated like/repost previews")
    func actionPostResolution() async throws {
        let model = NotificationsModel()
        let reply = Item(
            uri: "at://did:plc:alice/app.bsky.feed.post/reply1",
            cid: "bafyreply1",
            author: .init(did: "did:plc:alice", handle: "alice.test", displayName: "Alice", pronouns: nil, avatar: nil),
            reason: "reply",
            reasonSubject: "at://did:plc:viewer/app.bsky.feed.post/root1",
            record: .init(text: "Nice post!"),
            isRead: false,
            indexedAt: Date(timeIntervalSince1970: 1_700_000_000)
        )
        let replyTarget = try #require(model.actionPost(for: reply))
        #expect(replyTarget.uri == reply.uri)
        #expect(replyTarget.cid == "bafyreply1")
        #expect(replyTarget.text == "Nice post!")

        let like = Item(
            uri: "at://did:plc:alice/app.bsky.feed.like/like1",
            cid: "bafylike1",
            author: reply.author,
            reason: "like",
            reasonSubject: "at://did:plc:brand/app.bsky.feed.post/post1",
            record: .init(text: nil, subject: .init(uri: "at://did:plc:brand/app.bsky.feed.post/post1")),
            isRead: false,
            indexedAt: Date(timeIntervalSince1970: 1_700_000_000)
        )
        #expect(model.actionPost(for: like) == nil)
        let previewJSON = """
        {"posts":[{"uri":"at://did:plc:brand/app.bsky.feed.post/post1","cid":"bafypost1","author":{"did":"did:plc:brand","handle":"brand.test","displayName":"Brand"},"record":{"text":"Brand post"}}]}
        """.data(using: .utf8)!
        await model.loadPostPreview(for: like) { _, _ in previewJSON }
        let likeTarget = try #require(model.actionPost(for: like))
        #expect(likeTarget.uri == "at://did:plc:brand/app.bsky.feed.post/post1")
        #expect(likeTarget.cid == "bafypost1")
        #expect(likeTarget.author.did == "did:plc:brand")

        let follow = Item(
            uri: "at://did:plc:alice/app.bsky.graph.follow/f1",
            cid: "bafyfollow1",
            author: reply.author,
            reason: "follow",
            reasonSubject: nil,
            record: .init(text: nil),
            isRead: false,
            indexedAt: Date(timeIntervalSince1970: 1_700_000_000)
        )
        #expect(model.actionPost(for: follow) == nil)
    }
}
