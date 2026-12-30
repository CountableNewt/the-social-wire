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
    private(set) var mutualDIDs = Set<String>()

    func setMutual(_ mutual: Bool, for did: String) {
        guard mutualDIDs.contains(did) != mutual else { return }
        if mutual {
            mutualDIDs.insert(did)
        } else {
            mutualDIDs.remove(did)
        }
    }

    private(set) var deleted = Set<String>()
    private(set) var edits: [String: Edit] = [:]
    private(set) var extendedBodies: [String: ExtendedPostBody] = [:]
    private(set) var topics: [String: EuroskyTopicTag.Parsed] = [:]
    private(set) var externalWebTiles: [String: WebTileReference] = [:]
    private(set) var quotedWebTiles: [String: WebTileReference] = [:]
    private(set) var moderationLabels: [String: [TimelineLabel]] = [:]
    let relationships = SocialRelationshipStore()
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
        // Only trust AppView author envelopes. A user-authored record may contain arbitrary viewer fields.
        if let response = value.object {
            for row in response["feed"]?.array ?? [] {
                ingestPostAuthor(row.object?["post"])
            }
            for post in response["posts"]?.array ?? [] {
                ingestPostAuthor(post)
            }
            ingestThreadAuthors(response["thread"])
            ingestRelationship(response)
        }
        ingest(value)
    }

    private func ingestThreadAuthors(_ thread: JSONValue?) {
        guard let node = thread?.object else { return }
        ingestPostAuthor(node["post"])
        ingestThreadAuthors(node["parent"])
        for reply in node["replies"]?.array ?? [] {
            ingestThreadAuthors(reply)
        }
    }

    private func ingestPostAuthor(_ post: JSONValue?) {
        guard let post = post?.object else { return }
        if let author = post["author"]?.object { ingestRelationship(author) }
        if let record = post["embed"]?.object?["record"]?.object {
            if let author = (record["record"]?.object ?? record)["author"]?.object {
                ingestRelationship(author)
            }
        }
    }

    private func ingestRelationship(_ actor: [String: JSONValue]) {
        guard let did = actor["did"]?.string, let viewer = actor["viewer"]?.object else { return }
        setMutual(viewer["following"]?.string?.isEmpty == false && viewer["followedBy"]?.string?.isEmpty == false, for: did)
    }

    private func ingest(_ value: JSONValue) {
        switch value {
        case .array(let values): values.forEach(ingest)
        case .object(let object):
            relationships.ingest(object)
            // Quotes lose labels in the narrower Feeds model; retain the original envelopes.
            if let subject = object["uri"]?.string ?? object["did"]?.string,
               let labels = object["labels"]?.array {
                moderationLabels[subject] = labels.compactMap { item in
                    guard let label = item.object, let source = label["src"]?.string,
                          let value = label["val"]?.string else { return nil }
                    if let rawExpiry = label["exp"]?.string,
                       let expiry = DateFormatters.date(from: rawExpiry), expiry <= Date() { return nil }
                    return TimelineLabel(source: source, value: value, isNegation: label["neg"] == .bool(true))
                }
            } else if let subject = object["uri"]?.string ?? object["did"]?.string,
                      object["author"]?.object != nil || object["handle"]?.string != nil {
                moderationLabels[subject] = []
            }
            if let uri = object["uri"]?.string, let record = object["record"]?.object ?? object["value"]?.object {
                if let updatedAt = record["updatedAt"]?.string,
                   let original = record["originalText"]?.string,
                   let text = record["text"]?.string, edits[uri] == nil {
                    edits[uri] = Edit(cid: object["cid"]?.string, text: text, originalText: original, updatedAt: updatedAt,
                                      facets: PostManagementClient.timelineFacets(record["facets"]))
                }
                if let extended = ExtendedPostBody.resolve(record: record) {
                    extendedBodies[uri] = extended
                }
                let isReply = record["reply"] != nil
                if let rawTags = record["tags"]?.array?.compactMap(\.string),
                   let parsedTopic = EuroskyTopicTag.topic(in: rawTags, isReply: isReply) {
                    topics[uri] = parsedTopic
                }
                if let externalTile = WebTileReference.fromExternalRecordEmbed(record["embed"]?.object) {
                    externalWebTiles[uri] = externalTile
                }
                if let quotedTile = WebTileReference.fromQuotedRecordEmbed(
                    embed: object["embed"]?.object,
                    recordEmbed: record["embed"]?.object
                ) {
                    quotedWebTiles[uri] = quotedTile
                }
            }
            object.values.forEach(ingest)
        default: break
        }
    }
}
