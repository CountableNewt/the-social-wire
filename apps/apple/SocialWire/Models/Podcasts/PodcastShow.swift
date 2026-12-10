import Foundation

/// `app.thesocialwire.podcast.defs#show`
struct PodcastShow: Codable, Identifiable, Hashable, Sendable {
    let id: String
    let title: String
    let description: String?
    let artworkUrl: String?
    let feedUrl: String?
    let sourceKind: String
    let sourceUri: String?
    let visibility: String?
    let hosts: [PodcastHost]?

    var isPrivate: Bool { sourceKind == "private-rss" || visibility == "private" }
}
