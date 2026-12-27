import Foundation

struct PreferencesRecord: Codable, Equatable, Sendable {
    let type: String
    var readLaterService: String?
    var readLaterConnections: [String: ReadLaterConnectionPreferenceRecord]?
    var visibleFeeds: [String]?
    var showWire: Bool?
    var showCircle: Bool?
    var showFinance: Bool? = nil
    var hideFinancePerformance: Bool? = nil
    var hideFinanceCrypto: Bool? = nil
    var showSports: Bool? = nil
    var hideSportsScores: Bool? = nil
    var showToolsSection: Bool? = nil
    var hiddenTools: [String]? = nil
    var showSocial: Bool? = nil
    var showPodcasts: Bool? = nil
    var showTopLevelFeedUnreadCounts: Bool?
    var feedsWithUnreadCounts: [String]?
    var rssArticleOpenMode: String?
    var automaticallyMarkAsRead: Bool? = nil
    var articleLabelPreferences: [String: String]? = nil
    var savedFeedPosts: Bool? = nil
    var socialTerminology: JSONValue? = nil
    var appleAppearance: [String: JSONValue]? = nil
    var webAppearance: [String: JSONValue]? = nil
    var createdAt: String
    var updatedAt: String

    enum CodingKeys: String, CodingKey {
        case type = "$type"
        case readLaterService
        case readLaterConnections
        case visibleFeeds
        case showWire
        case showCircle
        case showFinance
        case hideFinancePerformance
        case hideFinanceCrypto
        case showSports
        case hideSportsScores
        case showToolsSection
        case hiddenTools
        case showSocial
        case showPodcasts
        case showTopLevelFeedUnreadCounts
        case feedsWithUnreadCounts
        case rssArticleOpenMode
        case automaticallyMarkAsRead
        case articleLabelPreferences
        case savedFeedPosts
        case socialTerminology
        case appleAppearance
        case webAppearance
        case createdAt
        case updatedAt
    }
}
