import Foundation
import Observation

/// Pages the viewer's own Bluesky lists from the App View.
@MainActor
@Observable
final class SocialListsModel {
    private struct Page: Decodable {
        let lists: [SocialListSummary]
        let cursor: String?
    }

    private(set) var lists: [SocialListSummary] = []
    private(set) var isLoading = false
    private(set) var didFail = false
    private var cursor: String?
    private var reachedEnd = false

    func refresh(services: AppServices) async {
        cursor = nil
        reachedEnd = false
        await load(services: services, replacing: true)
    }

    func loadMore(after list: SocialListSummary, services: AppServices) async {
        guard list.id == lists.last?.id, !reachedEnd, !isLoading else { return }
        await load(services: services, replacing: false)
    }

    private func load(services: AppServices, replacing: Bool) async {
        isLoading = true
        defer { isLoading = false }
        do {
            let actor = try await services.currentAccountDID()
            var query = ["actor": actor, "limit": "50"]
            if let cursor { query["cursor"] = cursor }
            let page = try JSONDecoder().decode(Page.self, from: try await services.appViewRequest("app.bsky.graph.getLists", query))
            lists = replacing ? page.lists : lists + page.lists
            cursor = page.cursor
            reachedEnd = page.cursor == nil || page.lists.isEmpty
            didFail = false
        } catch is CancellationError {
        } catch {
            didFail = true
        }
    }
}
