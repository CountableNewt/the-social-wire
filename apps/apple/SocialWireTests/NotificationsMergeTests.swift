import Foundation
import Testing
@testable import SocialWire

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
}
