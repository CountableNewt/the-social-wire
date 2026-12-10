import Foundation

/// Episodes the viewer queued or played, kept on this device so Up Next can show
/// private episodes without re-reading their feeds. Nothing here leaves the device.
@MainActor
struct PodcastEpisodeCache {
    struct Entry: Codable, Sendable {
        let episode: PodcastEpisode
        let showTitle: String?
        let storedAt: Date
    }

    private static let limit = 300
    let viewer: String
    var defaults: UserDefaults = .standard

    private var key: String { "the-social-wire.podcast-episodes.v1.\(PodcastRecordKey.make(viewer))" }

    private func read() -> [String: Entry] {
        guard let data = defaults.data(forKey: key) else { return [:] }
        return (try? JSONDecoder().decode([String: Entry].self, from: data)) ?? [:]
    }

    func remember(_ episodes: [PodcastEpisode], showTitle: String?) {
        guard !episodes.isEmpty else { return }
        var stored = read()
        for episode in episodes {
            stored[episode.id] = Entry(episode: episode, showTitle: showTitle ?? stored[episode.id]?.showTitle, storedAt: .now)
        }
        if stored.count > Self.limit {
            for (id, _) in stored.sorted(by: { $0.value.storedAt < $1.value.storedAt }).prefix(stored.count - Self.limit) { stored[id] = nil }
        }
        defaults.set(try? JSONEncoder().encode(stored), forKey: key)
    }

    func entry(_ episodeID: String) -> Entry? { read()[episodeID] }

    func clear() { defaults.removeObject(forKey: key) }
}
