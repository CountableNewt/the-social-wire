import Foundation

/// A Podcast Index result; resolve its feed before subscribing.
struct PodcastDirectoryCandidate: Codable, Identifiable, Hashable, Sendable {
    let provider: String
    let id: String
    let title: String
    let description: String?
    let artworkUrl: String?
    let feedUrl: String
}
