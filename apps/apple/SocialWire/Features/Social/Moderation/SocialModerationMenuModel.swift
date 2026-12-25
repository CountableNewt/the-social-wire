import Feeds
import Foundation
import Observation

/// Presentation state shared by a moderation menu and the dialogs its owner presents.
@MainActor
@Observable
final class SocialModerationMenuModel {
    struct Failure {
        let title: LocalizedStringResource
        let message: String
        let requiresAuthorization: Bool
    }

    struct BlockTarget: Equatable {
        let did: String
        let handle: String?
    }

    var blockTarget: BlockTarget?
    var reportSubject: SocialReportSubject?
    var failure: Failure?
    private(set) var isPerforming = false

    @discardableResult
    func perform(_ action: SocialModerationAction, services: AppServices) async -> Bool {
        guard !isPerforming else { return false }
        isPerforming = true
        defer { isPerforming = false }
        do {
            try await services.moderate(action)
            return true
        } catch {
            failure = Self.failure(for: action, error: error)
            return false
        }
    }

    static func failure(for action: SocialModerationAction, error: any Error) -> Failure {
        if case TimelineRequestError.authorizationRequired = error {
            return Failure(
                title: action.failureTitle,
                message: "Your sign-in does not include this permission yet. Sign in again to approve it.",
                requiresAuthorization: true
            )
        }
        return Failure(
            title: action.failureTitle,
            message: (error as? SocialModerationError)?.errorDescription ?? "Please try again.",
            requiresAuthorization: false
        )
    }
}
