import Foundation

/// Serializes bootstrap NDJSON event side-effects and pending first-unread selection.
@MainActor
final class BootstrapStreamCoordinator {
    var pendingStreamedEntriesPage: BootstrapEntriesPagePayloadDTO?
    var pendingStreamSelectedPublicationId: String?
    var countedPublicationIDs: Set<String>?
    private var unreadTask: Task<Void, Never>?
    private var selectionTask: Task<Void, Never>?

    func reset() {
        pendingStreamedEntriesPage = nil
        pendingStreamSelectedPublicationId = nil
        selectionTask?.cancel()
        selectionTask = nil
        countedPublicationIDs = nil
        unreadTask?.cancel()
        unreadTask = nil
    }

    // Private RSS counts are deliberately deferred until the sidebar has streamed.
    func fetchMissingUnreadCounts(
        publicationIDs: [String],
        fetch: @escaping @MainActor ([String]) async -> Void
    ) {
        guard let countedPublicationIDs else { return }
        self.countedPublicationIDs = nil
        let missing = publicationIDs.filter { !countedPublicationIDs.contains($0) }
        guard !missing.isEmpty else { return }
        unreadTask = Task { await fetch(missing) }
    }

    /// Queue a single pending-selection pass (replaces overlapping Tasks).
    func schedulePendingSelection(_ handler: @escaping @MainActor () async -> Void) {
        selectionTask?.cancel()
        selectionTask = Task { @MainActor in
            await handler()
        }
    }
}
