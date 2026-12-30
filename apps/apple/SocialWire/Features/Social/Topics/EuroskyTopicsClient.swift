import Feeds
import Foundation

/// Public unauthenticated client for mu.social's `topics.eurosky.tech` XRPC service.
struct EuroskyTopicsClient: Sendable {
    typealias Transport = @Sendable (URL) async throws -> (Data, URLResponse)

    static let defaultBaseURL = URL(string: "https://topics.eurosky.tech")!
    static let shared = EuroskyTopicsClient()
    static let searchMaxUTF8Bytes = 100
    static let pageSize = 25

    let baseURL: URL
    let transport: Transport

    init(
        baseURL: URL = EuroskyTopicsClient.defaultBaseURL,
        transport: @escaping Transport = { url in
            var request = URLRequest(url: url)
            request.setValue("application/json", forHTTPHeaderField: "Accept")
            return try await URLSession.shared.data(for: request)
        }
    ) {
        self.baseURL = baseURL
        self.transport = transport
    }

    static func searchQuery(for typed: String) -> String? {
        var trimmed = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !EuroskyTopicTag.key(for: trimmed).isEmpty else { return nil }
        while trimmed.utf8.count > searchMaxUTF8Bytes, !trimmed.isEmpty {
            trimmed.removeLast()
        }
        return trimmed.isEmpty ? nil : trimmed
    }

    static func isFeedGeneratorURI(_ uri: String) -> Bool {
        guard uri.hasPrefix("at://") else { return false }
        let parts = uri.dropFirst("at://".count).split(separator: "/", omittingEmptySubsequences: false)
        return parts.count == 3 && !parts[0].isEmpty && parts[1] == "app.bsky.feed.generator" && !parts[2].isEmpty
    }

    func trends(lang: String? = nil, limit: Int = 10) async throws -> EuroskyTrendsResponse {
        var query = [URLQueryItem(name: "limit", value: String(min(max(limit, 1), 50)))]
        if let lang, !lang.isEmpty {
            query.append(URLQueryItem(name: "lang", value: lang))
        }
        let data = try await get(nsid: "social.eurosky.topic.getTrends", query: query)
        return try JSONDecoder().decode(EuroskyTrendsResponse.self, from: data)
    }

    func searchTopics(query typed: String, limit: Int = 8) async throws -> [EuroskyTopicView] {
        guard let q = Self.searchQuery(for: typed) else { return [] }
        let data = try await get(
            nsid: "social.eurosky.topic.searchTopics",
            query: [
                URLQueryItem(name: "q", value: q),
                URLQueryItem(name: "limit", value: String(min(max(limit, 1), 25))),
            ]
        )
        return try JSONDecoder().decode(SearchResponse.self, from: data).topics
    }

    func topic(named topic: String) async throws -> EuroskyTopicView? {
        guard !EuroskyTopicTag.key(for: topic).isEmpty else { return nil }
        do {
            let data = try await get(
                nsid: "social.eurosky.topic.getTopic",
                query: [URLQueryItem(name: "topic", value: topic)]
            )
            return try JSONDecoder().decode(TopicResponse.self, from: data).topic
        } catch let error as ServiceError where error.code == "TopicNotFound" {
            return nil
        }
    }

    func topic(forFeedURI feedURI: String) async throws -> EuroskyTopicView? {
        guard Self.isFeedGeneratorURI(feedURI) else { return nil }
        do {
            let data = try await get(
                nsid: "social.eurosky.topic.getTopic",
                query: [URLQueryItem(name: "feed", value: feedURI)]
            )
            return try JSONDecoder().decode(TopicResponse.self, from: data).topic
        } catch let error as ServiceError where error.code == "TopicNotFound" {
            return nil
        }
    }

    func topicPostURIs(topic: String, cursor: String? = nil, limit: Int = pageSize) async throws -> EuroskyTopicPostsSkeleton {
        var query = [
            URLQueryItem(name: "topic", value: topic),
            URLQueryItem(name: "limit", value: String(min(max(limit, 1), 100))),
        ]
        if let cursor, !cursor.isEmpty {
            query.append(URLQueryItem(name: "cursor", value: cursor))
        }
        let data = try await get(nsid: "social.eurosky.topic.getTopicPosts", query: query)
        return try JSONDecoder().decode(EuroskyTopicPostsSkeleton.self, from: data)
    }

    /// Builds a QuillKit `TimelineSource` backed by `getTopicPosts` + viewer AppView `getPosts`.
    static func timelineSource(
        topic: String,
        client: EuroskyTopicsClient = .shared,
        fetchPostsByURIs: @escaping AppServices.PostsByURIsRequest
    ) -> any TimelineSource {
        ATProtoTimelineSource { parameters in
            let requestedLimit = parameters["limit"].flatMap(Int.init) ?? pageSize
            let limit = min(max(requestedLimit, 1), pageSize)
            let skeleton = try await client.topicPostURIs(
                topic: topic,
                cursor: parameters["cursor"],
                limit: limit
            )
            var seen = Set<String>()
            let uris = skeleton.feed.map(\.post).filter { $0.hasPrefix("at://") && seen.insert($0).inserted }
            guard !uris.isEmpty else {
                return Data("{\"feed\":[]}".utf8)
            }
            let postsData = try await fetchPostsByURIs(uris)
            guard let root = try JSONSerialization.jsonObject(with: postsData) as? [String: Any],
                  let posts = root["posts"] as? [[String: Any]] else {
                throw URLError(.cannotParseResponse)
            }
            var byURI: [String: [String: Any]] = [:]
            for post in posts {
                if let uri = post["uri"] as? String {
                    byURI[uri] = post
                }
            }
            let feedItems = uris.compactMap { uri -> [String: Any]? in
                guard let post = byURI[uri] else { return nil }
                return ["post": post]
            }
            var envelope: [String: Any] = ["feed": feedItems]
            if let cursor = skeleton.cursor, !cursor.isEmpty {
                envelope["cursor"] = cursor
            }
            return try JSONSerialization.data(withJSONObject: envelope)
        }
    }

    private func get(nsid: String, query: [URLQueryItem]) async throws -> Data {
        var components = URLComponents(url: baseURL.appending(path: "xrpc/\(nsid)"), resolvingAgainstBaseURL: false)
        components?.queryItems = query.isEmpty ? nil : query
        guard let url = components?.url else { throw URLError(.badURL) }
        let (data, response) = try await transport(url)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        guard 200..<300 ~= http.statusCode else {
            let err = try? JSONDecoder().decode(ErrorBody.self, from: data)
            throw ServiceError(status: http.statusCode, code: err?.error, message: err?.message)
        }
        return data
    }
}

private extension EuroskyTopicsClient {
    struct SearchResponse: Decodable { let topics: [EuroskyTopicView] }
    struct TopicResponse: Decodable { let topic: EuroskyTopicView }
    struct ErrorBody: Decodable { let error: String?; let message: String? }

    struct ServiceError: LocalizedError {
        let status: Int
        let code: String?
        let message: String?

        var errorDescription: String? {
            message ?? "Topics service returned HTTP \(status)."
        }
    }
}
