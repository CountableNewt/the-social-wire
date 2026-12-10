import Foundation

struct PodcastQueueItem: Codable, Hashable, Sendable {
    let episodeId: String
    let showId: String
}
