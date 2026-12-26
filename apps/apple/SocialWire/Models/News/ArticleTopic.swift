import Foundation

enum ArticleTopic: String, CaseIterable {
    case wire = "The Wire"
    case circle = "Your Circle"
    case sports = "Sports"
    case finance = "Finance"

    var symbol: String {
        switch self {
        case .wire: "globe"
        case .circle: "person.3"
        case .sports: "sportscourt"
        case .finance: "chart.line.uptrend.xyaxis"
        }
    }

#if canImport(Feeds)
    enum Provider: String, CaseIterable {
        case bluesky = "Bluesky"
        case blacksky = "Blacksky"

        var proxy: String {
            switch self {
            case .bluesky: ContentProviderPreferences.blueskyProxy
            case .blacksky: ContentProviderPreferences.blackskyProxy
            }
        }

        func scope(_ method: String) -> String {
            "rpc:" + method + "?aud=" + proxy.replacingOccurrences(of: "#", with: "%23")
        }

        // Feed and label metadata must use the same explicit provider. Missing definitions
        // fail closed in SocialModerationSnapshot, without retrying on another AppView.
        func load(topic: ArticleTopic, preferences: Data, labelers: [String],
                  get: @escaping @Sendable (String, String, [String: String]) async throws -> Data) async throws -> [Story] {
            let request: AppServices.AppViewRequest = { method, parameters in
                try await get(proxy, method, parameters)
            }
            var definitions: [Data] = []
            for did in labelers {
                try Task.checkCancellation()
                definitions.append(try await request("app.bsky.labeler.getServices", ["dids": did, "detailed": "true"]))
            }
            let policy = try SocialModerationSnapshot(preferencesData: preferences, activeLabelers: labelers, labelerData: definitions)
            try Task.checkCancellation()
            return try await topic.load(request: request, moderation: policy)
        }
    }

    func picksKey(viewer: String) -> String? {
        switch self {
        case .sports: "news.sports-picks." + viewer
        case .finance: "news.finance-picks." + viewer
        default: nil
        }
    }

    struct Story: Identifiable, Sendable {
        let id: String
        let url: URL
        let title: String
        let summary: String
        var sharers: [String: String] = [:]
        var score = 0.0

        func matches(_ term: String) -> Bool {
            let fields = [title, summary, url.host ?? ""] + Array(sharers.values)
            return fields.contains { $0.localizedCaseInsensitiveContains(term) }
        }
    }

    var generator: String? {
        switch self {
        case .wire: "at://did:plc:my3pekpwofgbgrpdfujffse5/app.bsky.feed.generator/aaahz2cdqtgo4"
        case .sports: "at://did:plc:lcn5zsz2e7kjwoe4ldf3chr5/app.bsky.feed.generator/aaanstr6k5dvo"
        case .finance: "at://did:plc:t26pw5zbvjkx5z5eo3axomoc/app.bsky.feed.generator/trending-finance"
        case .circle: nil
        }
    }

    func load(request: AppServices.AppViewRequest, moderation: SocialModerationSnapshot) async throws -> [Story] {
        let data: Data
        if let generator {
            data = try await request("app.bsky.feed.getFeed", ["limit": "100", "feed": generator])
        } else {
            data = try await request("app.bsky.feed.getTimeline", ["limit": "100"])
        }
        return try Self.rank(data, moderation: moderation)
    }

    private typealias Object = [String: Any]

    private static func permitted(_ actor: Object, moderation: SocialModerationSnapshot) -> Bool {
        let viewer = actor["viewer"] as? Object
        guard viewer?["blockedBy"] as? Bool != true, viewer?["muted"] as? Bool != true,
              viewer?["blocking"] as? String == nil, viewer?["mutedByList"] as? Object == nil,
              viewer?["blockingByList"] as? Object == nil, let did = actor["did"] as? String else { return false }
        return visible(actor, author: did, moderation: moderation)
    }

    private static func visible(_ object: Object, author: String, moderation: SocialModerationSnapshot) -> Bool {
        let labels = (object["labels"] as? [Object] ?? []).compactMap { label -> SocialModerationSnapshot.Label? in
            guard let source = label["src"] as? String, let value = label["val"] as? String else { return nil }
            return .init(source: source, value: value, negated: label["neg"] as? Bool ?? false)
        }
        return moderation.decision(labels: labels, authorDID: author) == .show
    }

    private static func key(_ url: URL) -> String {
        guard var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return url.absoluteString }
        parts.fragment = nil
        parts.host = parts.host?.lowercased()
        let kept = parts.queryItems?.filter {
            let name = $0.name.lowercased()
            return !name.hasPrefix("utm_") && !["fbclid", "gclid"].contains(name)
        } ?? []
        parts.queryItems = kept.isEmpty ? nil : kept
        return parts.string ?? url.absoluteString
    }

    static func rank(_ data: Data, moderation: SocialModerationSnapshot, now: Date = .now) throws -> [Story] {
        var stories: [String: Story] = [:]
        guard let root = try JSONSerialization.jsonObject(with: data) as? Object,
              let items = root["feed"] as? [Object] else {
            throw URLError(.cannotParseResponse)
        }
        for item in items {
            guard let post = item["post"] as? Object else { continue }
            guard let author = post["author"] as? Object, let did = author["did"] as? String,
                  permitted(author, moderation: moderation), visible(post, author: did, moderation: moderation),
                  let embed = post["embed"] as? Object, let external = embed["external"] as? Object,
                  let raw = external["uri"] as? String, let url = URL(string: raw),
                  url.scheme?.lowercased() == "https", url.host != nil, url.user == nil, url.password == nil,
                  let title = external["title"] as? String, !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { continue }
            let sharer = (item["reason"] as? Object)?["by"] as? Object ?? author
            guard permitted(sharer, moderation: moderation), let actor = sharer["did"] as? String,
                  let handle = sharer["handle"] as? String else { continue }
            let id = key(url)
            var story = stories[id] ?? Story(id: id, url: url, title: title, summary: external["description"] as? String ?? "")
            story.sharers[actor] = handle
            let engagement = ["likeCount", "replyCount", "repostCount", "quoteCount"].reduce(0.0) {
                $0 + max(0, post[$1] as? Double ?? 0)
            }
            let timestamp = post["indexedAt"] as? String ?? ""
            let date = try? Date.ISO8601FormatStyle().parse(timestamp)
            let hours = max(0, now.timeIntervalSince(date ?? .distantPast) / 3600)
            story.score = max(story.score, (1 + log1p(engagement)) / (1 + hours / 12))
            stories[id] = story
        }
        return stories.values.sorted {
            if $0.sharers.count != $1.sharers.count { return $0.sharers.count > $1.sharers.count }
            if $0.score != $1.score { return $0.score > $1.score }
            return $0.id < $1.id
        }
    }
#endif
}
