import Foundation

enum ModeratedAccountList: Hashable, Sendable {
    case muted
    case blocked

    var title: LocalizedStringResource {
        switch self {
        case .muted: "Muted Accounts"
        case .blocked: "Blocked Accounts"
        }
    }

    var systemImage: String {
        switch self {
        case .muted: "speaker.slash"
        case .blocked: "nosign"
        }
    }

    var method: String {
        switch self {
        case .muted: "app.bsky.graph.getMutes"
        case .blocked: "app.bsky.graph.getBlocks"
        }
    }
}
