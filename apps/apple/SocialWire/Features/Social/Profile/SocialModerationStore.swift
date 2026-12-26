import Foundation
import Observation

@MainActor
@Observable
final class SocialModerationStore {
    private(set) var snapshot: SocialModerationSnapshot?
    private(set) var errorMessage: String?
    private(set) var revision = UUID()
    @ObservationIgnored private var loading: Task<SocialModerationSnapshot, Error>?

    func load(services: AppServices) async {
        guard snapshot == nil else { return }
        let task: Task<SocialModerationSnapshot, Error>
        if let loading {
            task = loading
        } else {
            let preferencesRequest = services.preferencesRequest
            let activeLabelers = services.activeLabelerDIDs
            let appViewRequest = services.appViewRequest
            task = Task {
                async let preferences = preferencesRequest()
                let dids = try await activeLabelers()
                let definitions = try await Self.loadDefinitions(dids: dids, request: appViewRequest)
                return try await SocialModerationSnapshot(preferencesData: preferences, activeLabelers: dids, labelerData: definitions)
            }
            loading = task
            errorMessage = nil
        }
        let startedRevision = revision
        do {
            let loaded = try await task.value
            guard revision == startedRevision else { return }
            snapshot = loaded
            errorMessage = nil
        } catch {
            guard revision == startedRevision else { return }
            errorMessage = "Moderation Settings Are Unavailable. Posts Are Withheld Until Settings Can Be Loaded."
        }
        loading = nil
    }

    nonisolated static func loadDefinitions(
        dids: [String],
        request: @escaping @Sendable (String, [String: String]) async throws -> Data
    ) async throws -> [Data] {
        try await withThrowingTaskGroup(of: (Int, Data).self) { group in
            for (index, did) in dids.enumerated() {
                group.addTask {
                    let data = try await request("app.bsky.labeler.getServices", ["dids": did, "detailed": "true"])
                    return (index, data)
                }
            }
            var results: [Int: Data] = [:]
            for try await (index, data) in group { results[index] = data }
            return dids.indices.compactMap { results[$0] }
        }
    }

    func refresh(services: AppServices) async {
        loading?.cancel()
        loading = nil
        snapshot = nil
        revision = UUID()
        await load(services: services)
    }
}
