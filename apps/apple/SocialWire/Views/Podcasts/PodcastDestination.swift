import Foundation

/// The Podcasts sidebar selection.
enum PodcastDestination: Hashable, Sendable {
    case upNext
    case clips
    case show(String)
}
