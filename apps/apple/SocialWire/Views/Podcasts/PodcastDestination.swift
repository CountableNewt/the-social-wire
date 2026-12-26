import Foundation

/// The active podcast feed filter.
enum PodcastDestination: Hashable, Sendable {
    case feed
    case allPodcasts
    case upNext
    case clips
    case show(String)
}
