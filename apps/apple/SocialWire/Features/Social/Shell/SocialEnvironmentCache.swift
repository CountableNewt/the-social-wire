import Foundation

/// Holds the one `SocialEnvironment` for the signed-in viewer.
///
/// Created synchronously the first time a Social view asks for it, without mutating SwiftUI
/// state during `body`. Two body passes therefore can't build two environments, which would
/// leave the timeline bound to a model whose initial load was never started.
@MainActor
final class SocialEnvironmentCache {
    private var current: SocialEnvironment?

    func environment(for viewerDID: String, make: () -> SocialEnvironment) -> SocialEnvironment {
        if let current, current.viewerDID == viewerDID { return current }
        let environment = make()
        current = environment
        return environment
    }

    /// The cached environment only if it still belongs to `viewerDID`.
    func existing(for viewerDID: String?) -> SocialEnvironment? {
        guard let current, current.viewerDID == viewerDID else { return nil }
        return current
    }
}
