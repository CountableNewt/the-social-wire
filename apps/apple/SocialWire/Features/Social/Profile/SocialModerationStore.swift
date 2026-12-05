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
                var definitions: [Data] = []
                for did in dids {
                    definitions.append(try await appViewRequest("app.bsky.labeler.getServices", ["dids": did, "detailed": "true"]))
                }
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

    func refresh(services: AppServices) async {
        loading?.cancel()
        loading = nil
        snapshot = nil
        revision = UUID()
        await load(services: services)
    }
}
