import Foundation

/// `app.thesocialwire.podcast.subscription` in the personal Space. Private feed URLs stay here.
struct PodcastSubscription: Codable, Identifiable, Hashable, Sendable {
    static let collection = "app.thesocialwire.podcast.subscription"

    var rkey: String = ""
    let kind: String
    let showId: String?
    let feedUrl: String
    let title: String
    let artworkUrl: String?
    let createdAt: String

    var id: String { rkey }
    var isPrivate: Bool { kind == "private" }

    /// Public shows key by catalog ID; private feeds by URL, matching the web client.
    var keySource: String { kind == "public" && showId != nil ? "show|\(showId!)" : "private|\(feedUrl)" }

    enum CodingKeys: String, CodingKey { case kind, showId, feedUrl, title, artworkUrl, createdAt }

    var record: JSONValue {
        var object: [String: JSONValue] = [
            "$type": .string(Self.collection), "kind": .string(kind), "feedUrl": .string(feedUrl),
            "title": .string(title), "createdAt": .string(createdAt),
        ]
        if let showId { object["showId"] = .string(showId) }
        if let artworkUrl { object["artworkUrl"] = .string(artworkUrl) }
        return .object(object)
    }
}
