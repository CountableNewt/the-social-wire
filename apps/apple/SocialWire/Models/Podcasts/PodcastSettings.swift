import Foundation

/// `app.thesocialwire.podcast.settings/self` in the personal Space.
struct PodcastSettings: Codable, Hashable, Sendable {
    static let collection = "app.thesocialwire.podcast.settings"
    static let maximumQueue = 200

    var playbackRate: Int = 100
    var skipSilence = false
    var skipForwardSeconds: Int? = 30
    var skipBackSeconds: Int? = 15
    var queue: [PodcastQueueItem] = []
    var updatedAt: String?

    var speed: Double { Double(playbackRate) / 100 }
    var forwardInterval: Int { skipForwardSeconds ?? 30 }
    var backInterval: Int { skipBackSeconds ?? 15 }

    /// Clamps values written by any client to the lexicon's bounds.
    func normalized() -> PodcastSettings {
        var copy = self
        copy.playbackRate = min(300, max(50, playbackRate))
        if let value = skipForwardSeconds, !(5...120).contains(value) { copy.skipForwardSeconds = 30 }
        if let value = skipBackSeconds, !(5...120).contains(value) { copy.skipBackSeconds = 15 }
        copy.queue = Array(queue.prefix(Self.maximumQueue))
        return copy
    }

    var record: JSONValue {
        let value = normalized()
        return .object([
            "$type": .string(Self.collection), "playbackRate": .number(Double(value.playbackRate)),
            "skipSilence": .bool(value.skipSilence), "skipForwardSeconds": .number(Double(value.forwardInterval)),
            "skipBackSeconds": .number(Double(value.backInterval)),
            "queue": .array(value.queue.map { .object(["episodeId": .string($0.episodeId), "showId": .string($0.showId)]) }),
            "updatedAt": .string(ISO8601DateFormatter().string(from: .now)),
        ])
    }
}
