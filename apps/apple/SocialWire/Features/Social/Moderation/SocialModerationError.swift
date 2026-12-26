import Foundation

enum SocialModerationError: LocalizedError, Equatable {
    case invalidAccount
    case invalidThread
    case invalidBlockRecord
    case detailsTooLong

    var errorDescription: String? {
        switch self {
        case .invalidAccount: "Select a valid account."
        case .invalidThread: "This thread is unavailable."
        case .invalidBlockRecord: "The block record does not belong to this account."
        case .detailsTooLong: "Report details must be 2,000 characters or fewer."
        }
    }
}
