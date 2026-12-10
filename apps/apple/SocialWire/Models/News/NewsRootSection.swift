import Foundation

enum NewsRootSection: String, CaseIterable, Codable, Identifiable, Hashable {
    var id: String { rawValue }

    var title: LocalizedStringResource {
        switch self {
        case .readLater: "Read Later"
        case .feeds: "News"
        case .lists: "Lists"
        case .social: "Social"
        case .messages: "DMs"
        case .podcasts: "Podcasts"
        }
    }

    case readLater
    case feeds
    case lists
    /// Bluesky timeline with Notifications, Explore, Bookmarks, and Lists in its top bar.
    case social
    /// Bluesky direct messages.
    case messages
    /// Podcast listening, available on iOS where enabled.
    case podcasts

    /// Reader sections own feed slots; Social and DMs keep their own navigation.
    var isReaderSection: Bool {
        switch self {
        case .readLater, .feeds, .lists: true
        case .social, .messages, .podcasts: false
        }
    }

    var systemImage: String {
        switch self {
        case .readLater: "bookmark"
        case .feeds: "newspaper"
        case .lists: "list.bullet"
        case .social: "at"
        case .messages: "bubble.left.and.text.bubble.right"
        case .podcasts: "headphones"
        }
    }

    var fallbackSlot: NewsTabSlot {
        switch self {
        case .readLater: .readLater
        case .feeds: .subscribed
        case .lists, .social, .messages, .podcasts: .standardList("")
        }
    }

    var emptyTitle: LocalizedStringResource {
        switch self {
        case .readLater: "Nothing Saved"
        case .feeds: "No Feeds"
        case .lists: "No Lists"
        case .social: "No Posts"
        case .messages: "No Conversations"
        case .podcasts: "No Podcasts"
        }
    }

    var emptyDescription: LocalizedStringResource {
        switch self {
        case .readLater: "Saved articles will appear here."
        case .feeds: "Available feeds will appear here."
        case .lists: "Your reader lists will appear here."
        case .social: "Posts from people you follow will appear here."
        case .messages: "Your direct messages will appear here."
        case .podcasts: "Podcasts you subscribe to will appear here."
        }
    }
}
