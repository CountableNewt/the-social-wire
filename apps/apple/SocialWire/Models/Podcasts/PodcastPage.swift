import Foundation

struct PodcastPage: Codable, Sendable {
    let show: PodcastShow
    let episodes: [PodcastEpisode]
    let shows: [PodcastShow]?
    let cursor: String?
}
