import Foundation

/// `app.thesocialwire.podcast.progress` in the personal Space, keyed by `PodcastRecordKey(episodeId)`.
struct PodcastProgress: Codable, Hashable, Sendable {
    static let collection = "app.thesocialwire.podcast.progress"

    let episodeId: String
    let showId: String
    let positionMs: Int
    let durationMs: Int?
    let completed: Bool
    let updatedAt: String

    var positionSeconds: Double { Double(positionMs) / 1000 }

    var record: JSONValue {
        var object: [String: JSONValue] = [
            "$type": .string(Self.collection), "episodeId": .string(episodeId), "showId": .string(showId),
            "positionMs": .number(Double(positionMs)), "completed": .bool(completed), "updatedAt": .string(updatedAt),
        ]
        if let durationMs { object["durationMs"] = .number(Double(durationMs)) }
        return .object(object)
    }
}
