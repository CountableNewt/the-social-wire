import Foundation

enum SocialPostAccountAction: String, Identifiable {
    case like, repost, bookmark, reply, quote

    var id: String { rawValue }

    var title: LocalizedStringResource {
        switch self {
        case .like: "Like"
        case .repost: "Repost"
        case .bookmark: "Bookmark"
        case .reply: "Reply"
        case .quote: "Quote"
        }
    }

    var isComposer: Bool { self == .reply || self == .quote }
}
