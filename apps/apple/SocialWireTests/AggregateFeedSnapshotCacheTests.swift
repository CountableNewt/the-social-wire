import Foundation
import Testing
@testable import SocialWire

@Suite("Aggregate feed snapshots")
struct AggregateFeedSnapshotCacheTests {
    private func entry(_ id: String) -> EntryListItem {
        EntryListItem(entryId: id, title: id, summary: nil, publishedAt: "2026-12-01T00:00:00Z", thumbnailUrl: nil, thumbnailFallbackUrl: nil)
    }

    @Test("Snapshots are scoped by feed and filter and keep their cursor")
    func scopedByFeedAndFilter() {
        var cache = AggregateFeedSnapshotCache()
        cache.store([entry("a")], cursor: "next", for: .topLevel(.subscribed), filter: .unread)

        let snapshot = cache.snapshot(for: .topLevel(.subscribed), filter: .unread)
        #expect(snapshot?.entries.map(\.entryId) == ["a"])
        #expect(snapshot?.cursor == "next")
        #expect(cache.snapshot(for: .topLevel(.subscribed), filter: .all) == nil)
        #expect(cache.snapshot(for: .topLevel(.following), filter: .unread) == nil)
    }

    @Test("Clearing entries while switching scopes keeps the previous snapshot")
    func ignoresEmptyLists() {
        var cache = AggregateFeedSnapshotCache()
        cache.store([entry("a")], cursor: nil, for: .folder("news"), filter: .all)
        cache.store([], cursor: nil, for: .folder("news"), filter: .all)

        #expect(cache.snapshot(for: .folder("news"), filter: .all)?.entries.map(\.entryId) == ["a"])
    }

    @Test("Feeds are stale when missing or older than the warm interval")
    func staleness() {
        var cache = AggregateFeedSnapshotCache()
        let storedAt = Date(timeIntervalSince1970: 1_000)
        #expect(cache.isStale(.topLevel(.following), filter: .all, maxAge: 180, now: storedAt))

        cache.store([entry("a")], cursor: nil, for: .topLevel(.following), filter: .all, at: storedAt)
        #expect(!cache.isStale(.topLevel(.following), filter: .all, maxAge: 180, now: storedAt.addingTimeInterval(179)))
        #expect(cache.isStale(.topLevel(.following), filter: .all, maxAge: 180, now: storedAt.addingTimeInterval(180)))

        cache.removeAll()
        #expect(cache.snapshot(for: .topLevel(.following), filter: .all) == nil)
    }
}
