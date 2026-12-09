import Foundation

/// Last rows shown for each aggregate feed (Subscribed, Following, folder, list) and filter.
///
/// Switching feeds paints these rows immediately while the first page refreshes in the
/// background, instead of clearing the list behind a spinner. In memory only; the owner
/// clears it when the viewer changes.
struct AggregateFeedSnapshotCache {
    struct Key: Hashable {
        let selection: FeedSelection
        let filter: ReaderFilter
    }

    /// Rows plus the cursor that continues after them, so a restored feed keeps paginating.
    struct Snapshot {
        let entries: [EntryListItem]
        let cursor: String?
        let storedAt: Date
    }

    private var snapshots: [Key: Snapshot] = [:]

    func snapshot(for selection: FeedSelection, filter: ReaderFilter) -> Snapshot? {
        snapshots[Key(selection: selection, filter: filter)]
    }

    /// True when the feed has no snapshot or its rows were stored more than `maxAge` ago.
    func isStale(
        _ selection: FeedSelection,
        filter: ReaderFilter,
        maxAge: TimeInterval,
        now: Date = .now
    ) -> Bool {
        guard let snapshot = snapshot(for: selection, filter: filter) else { return true }
        return now.timeIntervalSince(snapshot.storedAt) >= maxAge
    }

    /// Empty lists are ignored: callers clear `entries` while switching scopes, and an empty
    /// snapshot would hide the previous rows without saving a request.
    mutating func store(
        _ entries: [EntryListItem],
        cursor: String?,
        for selection: FeedSelection,
        filter: ReaderFilter,
        at date: Date = .now
    ) {
        guard !entries.isEmpty else { return }
        snapshots[Key(selection: selection, filter: filter)] = Snapshot(
            entries: entries,
            cursor: cursor,
            storedAt: date
        )
    }

    mutating func removeAll() {
        snapshots.removeAll()
    }
}
