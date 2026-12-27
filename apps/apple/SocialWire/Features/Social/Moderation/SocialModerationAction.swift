import Foundation

enum SocialModerationAction: Equatable, Sendable {
    case muteAccount(did: String)
    case unmuteAccount(did: String)
    case blockAccount(did: String)
    case unblockAccount(did: String, blockingURI: String)
    case muteThread(rootURI: String)
    case unmuteThread(rootURI: String)
    case report(SocialReportSubject, reason: SocialReportReason, details: String)

    var failureTitle: LocalizedStringResource {
        switch self {
        case .muteAccount: "Could Not Mute Account"
        case .unmuteAccount: "Could Not Unmute Account"
        case .blockAccount: "Could Not Block Account"
        case .unblockAccount: "Could Not Unblock Account"
        case .muteThread: "Could Not Mute Thread"
        case .unmuteThread: "Could Not Unmute Thread"
        case .report: "Could Not Send Report"
        }
    }
}
