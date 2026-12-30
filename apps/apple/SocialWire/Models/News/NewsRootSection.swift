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
        case .streams: "Streams"
        case .minis: "Minis"
        }
    }

    case readLater
    case feeds
    case lists
    /// Bluesky timeline with Notifications, Explore, Bookmarks, and Lists in its top bar.
    case social
    /// Bluesky direct messages.
    case messages
    /// Podcast listening, where enabled.
    case podcasts
    case streams
    case minis

    /// Reader sections own feed slots; Social and DMs keep their own navigation.
    var isReaderSection: Bool {
        switch self {
        case .readLater, .feeds, .lists: true
        case .social, .messages, .podcasts: false
        case .streams, .minis: false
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
        case .streams: "video"
        case .minis: "square.grid.2x2"
        }
    }

    var fallbackSlot: NewsTabSlot {
        switch self {
        case .readLater: .readLater
        case .feeds: .subscribed
        case .lists, .social, .messages, .podcasts: .standardList("")
        case .streams, .minis: .standardList("")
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
        case .streams: "No Live Streams"
        case .minis: "No Minis"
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
        case .streams: "Live channels will appear here."
        case .minis: "Interactive Web Tiles will appear here."
        }
    }
}
