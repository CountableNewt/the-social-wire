import Foundation

/// A clip in the viewer's repository, as listed in My Clips.
struct PodcastPublishedClip: Identifiable, Hashable, Sendable {
    let uri: String
    let rkey: String
    let title: String
    let showTitle: String
    let episodeTitle: String
    let createdAt: String

    var id: String { uri }
}
