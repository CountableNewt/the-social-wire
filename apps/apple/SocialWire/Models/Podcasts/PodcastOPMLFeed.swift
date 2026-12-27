import Foundation

struct PodcastOPMLFeed: Identifiable, Equatable, Sendable {
    let url: String
    let title: String
    var isPrivate: Bool

    var id: String { url }
}
