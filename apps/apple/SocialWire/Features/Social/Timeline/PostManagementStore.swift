import Feeds
import Foundation
import Observation

/// Viewer-scoped overlays keep stale AppView responses from restoring deleted or edited posts.
@MainActor
@Observable
final class PostManagementStore {
    struct Edit: Sendable {
        var cid: String? = nil
        let text: String
        let originalText: String
        let updatedAt: String
        let facets: [TimelineFacet]
    }
    private(set) var deleted = Set<String>()
    private(set) var edits: [String: Edit] = [:]
    @ObservationIgnored private var accountAgeRequests: [String: Task<Date?, Never>] = [:]

    /// Share the profile lookup between all visible posts by the same viewer.
    func accountCreatedAt(did: String, request: @escaping AppServices.AppViewRequest) async -> Date? {
        if let task = accountAgeRequests[did] { return await task.value }
        let task = Task<Date?, Never> {
            guard let data = try? await request("app.bsky.actor.getProfile", ["actor": did]),
                  let profile = try? JSONDecoder().decode([String: JSONValue].self, from: data),
                  profile["did"]?.string == did else { return nil }
            return PostManagementClient.date(profile["createdAt"]?.string)
        }
        accountAgeRequests[did] = task
        let value = await task.value
        if value == nil { accountAgeRequests.removeValue(forKey: did) }
        return value
    }
    func markDeleted(_ uri: String) { deleted.insert(uri) }
    func markEdited(_ uri: String, edit: Edit) { edits[uri] = edit }

    /// Read the original envelopes before Feeds decodes its narrower post model.
    func ingest(_ data: Data) {
        guard let value = try? JSONDecoder().decode(JSONValue.self, from: data) else { return }
        ingest(value)
    }

    private func ingest(_ value: JSONValue) {
        switch value {
        case .array(let values): values.forEach(ingest)
        case .object(let object):
            if let uri = object["uri"]?.string, let record = object["record"]?.object,
               let updatedAt = record["updatedAt"]?.string,
               let original = record["originalText"]?.string,
               let text = record["text"]?.string, edits[uri] == nil {
                edits[uri] = Edit(cid: object["cid"]?.string, text: text, originalText: original, updatedAt: updatedAt,
                                  facets: PostManagementClient.timelineFacets(record["facets"]))
            }
            object.values.forEach(ingest)
        default: break
        }
    }
}
