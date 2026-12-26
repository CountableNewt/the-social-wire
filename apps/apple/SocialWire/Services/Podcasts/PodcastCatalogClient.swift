import Foundation

/// The feed may carry a credential; resolve it as a private show instead.
struct PodcastPrivateFeedError: LocalizedError, Sendable {
    let message: String
    var errorDescription: String? { message }
}

/// Podcast catalog calls to the AppView. Episodes play from the publisher; nothing here relays audio.
@MainActor
struct PodcastCatalogClient {
    let gateway: SocialWireGatewayClient
    let viewer: String

    private struct Failure: Decodable { let error: String?; let message: String? }
    private struct Subscriptions: Decodable { let shows: [PodcastShow]; let missing: [String] }
    private struct Episodes: Decodable { let episodes: [PodcastEpisode]; let cursor: String? }
    private struct Search: Decodable { let candidates: [PodcastDirectoryCandidate] }
    private struct Chapters: Decodable { let chapters: [PodcastChapter] }

    private func call<Value: Decodable>(_ nsid: String, method: String = "GET", query: [String: String] = [:],
                                        repeated: [String: [String]] = [:], body: [String: Any]? = nil, fallback: String) async throws -> Value {
        let data = try body.map { try JSONSerialization.data(withJSONObject: $0) }
        let result = try await gateway.podcastRequest(method: method, nsid: nsid, query: query, repeatedQuery: repeated, body: data, expectedViewer: viewer)
        guard (200..<300).contains(result.statusCode) else {
            let failure = try? JSONDecoder().decode(Failure.self, from: result.body)
            let message = failure?.message?.isEmpty == false ? failure!.message! : fallback
            if failure?.error == "PrivateFeed" { throw PodcastPrivateFeedError(message: message) }
            throw PodcastCatalogError(statusCode: result.statusCode, message: message)
        }
        return try JSONDecoder().decode(Value.self, from: result.body)
    }

    func resolve(_ url: String) async throws -> PodcastPage {
        try await call("resolveShow", method: "POST", body: ["url": url], fallback: "This Podcast Could Not Be Added.")
    }

    func resolvePrivate(_ feedURL: String, cursor: String? = nil) async throws -> PodcastPage {
        var body: [String: Any] = ["feedUrl": feedURL]
        if let cursor { body["cursor"] = cursor }
        return try await call("resolvePrivateShow", method: "POST", body: body, fallback: "This Private Podcast Could Not Be Loaded.")
    }

    func putSubscriptions(_ showIDs: [String]) async throws -> (shows: [PodcastShow], missing: [String]) {
        let reply: Subscriptions = try await call("putSubscriptions", method: "POST",
            body: ["subscriptions": showIDs.map { ["showId": $0] }], fallback: "Podcast Subscriptions Could Not Be Refreshed.")
        return (reply.shows, reply.missing)
    }

    func episodes(showID: String, cursor: String? = nil) async throws -> (episodes: [PodcastEpisode], cursor: String?) {
        var query = ["showId": showID, "limit": "50"]
        if let cursor { query["cursor"] = cursor }
        let reply: Episodes = try await call("getEpisodes", query: query, fallback: "Episodes Could Not Be Loaded.")
        return (reply.episodes, reply.cursor)
    }

    func search(_ text: String) async throws -> [PodcastDirectoryCandidate] {
        let reply: Search = try await call("findPodcasts", method: "POST",
            body: ["query": text, "scope": "directory", "kind": "shows", "limit": 30], fallback: "Podcast Search Is Unavailable.")
        return reply.candidates
    }

    func chapters(for episode: PodcastEpisode) async throws -> [PodcastChapter] {
        guard let source = episode.chapterSourceUrl else { return episode.chapters ?? [] }
        var query = ["url": source]
        if let duration = episode.durationSeconds { query["durationSeconds"] = String(duration) }
        let reply: Chapters = try await call("getChapters", query: query, fallback: "Chapters Could Not Be Loaded.")
        return reply.chapters
    }

    func transcript(_ reference: PodcastTranscriptReference) async throws -> PodcastTranscript {
        try await call("getTranscript", query: ["url": reference.url, "type": reference.type], fallback: "Transcript Could Not Be Loaded.")
    }
}
