import Foundation

/// Social destinations reached from the Social tab's top bar rather than the tab bar.
enum SocialSection: String, CaseIterable, Identifiable, Hashable {
    case feeds
    case notifications
    case explore
    case bookmarks
    case lists

    var id: String { rawValue }

    var title: LocalizedStringResource {
        switch self {
        case .feeds: "Feeds"
        case .notifications: "Notifications"
        case .explore: "Explore"
        case .bookmarks: "Bookmarks"
        case .lists: "Lists"
        }
    }

    var systemImage: String {
        switch self {
        case .feeds: "house"
        case .notifications: "bell"
        case .explore: "magnifyingglass"
        case .bookmarks: "bookmark"
        case .lists: "list.bullet.rectangle"
        }
    }

    /// Filled variant marks the section currently shown.
    var selectedSystemImage: String {
        switch self {
        case .explore: "magnifyingglass"
        default: systemImage + ".fill"
        }
    }
}
