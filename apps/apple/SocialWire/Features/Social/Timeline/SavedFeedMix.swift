import ATProtoCore
import Feeds
import Foundation
import Observation

/// Supplemental requests run independently of Following and never own its cursor.
@MainActor
@Observable
final class SavedFeedMix {
    private(set) var sources: [String: PinnedFeed] = [:]
    private(set) var reposters: [String: [TimelineAuthor]] = [:]
    private(set) var groups: [TimelineThreadGroup]?
    @ObservationIgnored private var candidates: [(TimelinePost, PinnedFeed)] = []
    @ObservationIgnored private var feeds: [ATProtoCore.ATURI]?
    @ObservationIgnored private var cursors: [ATProtoCore.ATURI: String] = [:]
    @ObservationIgnored private var exhausted: Set<ATProtoCore.ATURI> = []
    @ObservationIgnored private var loadedPages = 0
    @ObservationIgnored private var revision = 0

    func reset() {
        revision += 1
        feeds = nil
        candidates = []
        cursors = [:]
        exhausted = []
        loadedPages = 0
        groups = nil
        sources = [:]
        reposters = [:]
    }

    static func savedGenerators(in data: Data) throws -> [ATProtoCore.ATURI] {
        let object = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        let prefs = object?["preferences"] as? [[String: Any]] ?? []
        let values: [String]
        if let current = prefs.first(where: { $0["$type"] as? String == "app.bsky.actor.defs#savedFeedsPrefV2" }) {
            let items = current["items"] as? [[String: Any]] ?? []
            values = items.compactMap { $0["type"] as? String == "feed" ? $0["value"] as? String : nil }
        } else {
            let legacy = prefs.first { $0["$type"] as? String == "app.bsky.actor.defs#savedFeedsPref" }
            values = legacy?["saved"] as? [String] ?? legacy?["pinned"] as? [String] ?? []
        }
        var seen = Set<ATProtoCore.ATURI>()
        return values.compactMap {
            guard let uri = try? ATProtoCore.ATURI($0), uri.collection?.description == "app.bsky.feed.generator",
                  uri.recordKey != nil, seen.insert(uri).inserted else { return nil }
            return uri
        }
    }

    func load(for timeline: TimelineModel, pages: Int, services: AppServices, pinned: [PinnedFeed]) async {
        guard pages > loadedPages, timeline.posts.count >= 4 else { return }
        if groups != nil { append([], following: timeline.posts) }
        let current = revision
        if feeds == nil {
            guard let data = try? await services.preferencesRequest(),
                  !Task.isCancelled, current == revision else { return }
            feeds = try? Self.savedGenerators(in: data)
        }
        guard let feeds, !feeds.isEmpty else { return }
        while loadedPages < pages {
            let available = feeds.filter { !exhausted.contains($0) }
            guard !available.isEmpty else { break }
            let start = (loadedPages * 2) % available.count
            let selected = (0..<min(2, available.count)).map { available[(start + $0) % available.count] }
            let request = services.appViewRequest
            let results = await withTaskGroup(of: (PinnedFeed, TimelinePage)?.self) { group in
                for uri in selected {
                    let cached = pinned.first { $0.uri == uri && $0.name != uri.recordKey?.description }
                    let cursor = cursors[uri]
                    group.addTask {
                        do {
                            let feed: PinnedFeed
                            if let cached {
                                feed = cached
                            } else {
                                feed = try await PinnedFeed.generator(uri, request: request)
                            }
                            let source = await services.feedTimelineSource(feed)
                            return (feed, try await source.timeline(cursor: cursor, limit: 14))
                        } catch { return nil }
                    }
                }
                var results: [ATProtoCore.ATURI: (PinnedFeed, TimelinePage)] = [:]
                for await result in group {
                    if let result { results[result.0.uri] = result }
                }
                return selected.compactMap { results[$0] }
            }
            guard !Task.isCancelled, current == revision else { return }
            loadedPages += 1
            for (feed, page) in results {
                if let cursor = page.cursor, !cursor.isEmpty, cursor != cursors[feed.uri] {
                    cursors[feed.uri] = cursor
                } else {
                    exhausted.insert(feed.uri)
                }
            }
            append(results, following: timeline.posts)
        }
    }

    func append(_ pages: [(PinnedFeed, TimelinePage)], following: [TimelinePost]) {
        for index in 0..<(pages.map { $0.1.posts.count }.max() ?? 0) {
            for (feed, page) in pages where page.posts.indices.contains(index) {
                candidates.append((page.posts[index], feed))
            }
        }
        var seen = Set(following.map(\.uri))
        var inserts = candidates.filter { seen.insert($0.0.uri).inserted }.makeIterator()
        var mixed: [TimelinePost] = []
        var origins: [String: PinnedFeed] = [:]
        for (index, post) in following.enumerated() {
            mixed.append(post)
            if (index + 1).isMultiple(of: 4), let (extra, feed) = inserts.next() {
                mixed.append(extra)
                origins[extra.uri] = feed
            }
        }
        var credits: [String: [TimelineAuthor]] = [:]
        HomeTimelineSource.collectReposters(candidates.map(\.0), into: &credits)
        reposters = credits
        sources = origins
        groups = TimelineThreadGroup.grouping(mixed)
    }
}
