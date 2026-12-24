import Feeds
import Observation

/// Capture all reasons before TimelineModel collapses repeated post URIs.
@Observable
@MainActor
final class HomeTimelineSource: TimelineSource {
    private let base: any TimelineSource
    private(set) var reposters: [String: [TimelineAuthor]] = [:]
    private(set) var generation = 0
    private(set) var pageCount = 0
    @ObservationIgnored private var requestGeneration = 0
    let mix = SavedFeedMix()

    init(base: any TimelineSource) {
        self.base = base
    }

    func timeline(cursor: String?, limit: Int) async throws -> TimelinePage {
        if cursor == nil { requestGeneration += 1 }
        let request = requestGeneration
        let page = try await base.timeline(cursor: cursor, limit: limit)
        try Task.checkCancellation()
        guard request == requestGeneration else { throw CancellationError() }
        if cursor == nil {
            generation = request
            pageCount = 0
            reposters = [:]
            mix.reset()
        }
        pageCount += 1
        Self.collectReposters(page.posts, into: &reposters)
        return page
    }

    static func collectReposters(_ posts: [TimelinePost], into result: inout [String: [TimelineAuthor]]) {
        for post in posts {
            guard let actor = post.repostedBy,
                  result[post.uri]?.contains(where: { $0.did == actor.did }) != true else { continue }
            result[post.uri, default: []].append(actor)
        }
    }
}
