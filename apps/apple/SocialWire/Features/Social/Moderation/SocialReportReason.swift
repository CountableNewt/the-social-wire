import Foundation

enum SocialReportReason: String, CaseIterable, Identifiable, Sendable {
    case spam = "com.atproto.moderation.defs#reasonSpam"
    case violation = "com.atproto.moderation.defs#reasonViolation"
    case misleading = "com.atproto.moderation.defs#reasonMisleading"
    case sexual = "com.atproto.moderation.defs#reasonSexual"
    case other = "com.atproto.moderation.defs#reasonOther"

    var id: String { rawValue }

    var title: LocalizedStringResource {
        switch self {
        case .spam: "Spam"
        case .violation: "Rules Violation"
        case .misleading: "Misleading"
        case .sexual: "Unwanted Sexual Content"
        case .other: "Other"
        }
    }
}
