import Foundation
import ReadStateCore

@MainActor
struct ArticlePublisher {
    let xrpc: XRPCClient

    func publish(_ draft: PrivateArticleDraft, viewer: String) async throws {
        guard xrpc.currentViewerDID == viewer else { throw ReadStateSyncFailure.accountChanged }
        let space = try await xrpc.personalSpaceClient()
        guard space.did == viewer else { throw ReadStateSyncFailure.accountChanged }
        let reader = PrivateArticleDraftReader(client: space)
        guard let current = try await reader.drafts().first(where: { $0.id == draft.id }),
              current.revision == draft.revision else {
            throw SocialWireError.badResponse("This Draft Changed on Another Device. Refresh It Before Publishing.")
        }
        let publications = try await ArticlePublicationReader(xrpc: xrpc).publications(viewer: viewer)
        guard let site = current.payload["publicationUri"]?.string,
              let publication = publications.first(where: { $0.id == site }),
              publication.isExternalEditingSupported, publication.supportsMarkdownPublishing else {
            throw SocialWireError.badResponse("This Publication Is Not Supported for Publishing Yet.")
        }
        let record = try makeRecord(current, site: site)
        let cover = try await ArticleCover.load(current, reader: reader)
        guard let createdAt = current.payload["createdAt"]?.string else {
            throw SocialWireError.badResponse("Invalid Article Draft.")
        }
        let key = try ArticlePublicationKey.make(draftID: current.id, createdAt: createdAt)
        let claimed: PrivateArticleDraft
        if let existingKey = current.payload["publishingRecordKey"]?.string {
            guard existingKey == key, UUID(uuidString: current.payload["publicationClaimId"]?.string ?? "") != nil,
                  current.payload["scheduleRecordKey"] == nil, current.payload["publishedUri"] == nil else {
                throw SocialWireError.badResponse("The Publication Claim Could Not Be Verified.")
            }
            claimed = current
        } else {
            guard !current.isLocked else { throw SocialWireError.badResponse("This Draft Is Already Published or Scheduled.") }
            let stamp = ISO8601DateFormatter().string(from: Date())
            let claim = UUID().uuidString.lowercased()
            try await PrivateArticleDraftWriter(client: space).claimPublication(
                current, recordKey: key, claimID: claim, timestamp: stamp
            )
            guard let saved = try await reader.drafts().first(where: { $0.id == current.id }),
                  saved.revision == current.revision + 1,
                  saved.payload["publishingRecordKey"] == .string(key),
                  saved.payload["publicationClaimId"] == .string(claim),
                  saved.attachments == current.attachments,
                  saved.payload["coverAssetId"] == current.payload["coverAssetId"] else {
                throw SocialWireError.badResponse("The Publication Claim Could Not Be Verified.")
            }
            claimed = saved
        }
        // The claim timestamp makes the public payload identical after an interrupted write.
        var published = record
        published["publishedAt"] = .string(claimed.updatedAt)
        published["updatedAt"] = .string(claimed.updatedAt)
        // Only the explicitly selected cover leaves the personal Space, after the claim is durable.
        if let cover {
            let blob = try await xrpc.uploadBlob(data: cover.data, mimeType: cover.mimeType, expectedViewer: viewer)
            guard blob.type == "blob", blob.mimeType == cover.mimeType, blob.size == cover.data.count,
                  !blob.reference.link.isEmpty else {
                throw SocialWireError.badResponse("Could Not Verify the Uploaded Cover Image.")
            }
            published["coverImage"] = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(blob))
        }
        let reference = try await xrpc.createRecordOnce(
            collection: "site.standard.document", rkey: key, record: published, expectedViewer: viewer
        )
        try await PrivateArticleDraftWriter(client: space).completePublication(
            claimed, uri: reference.uri, mutation: UUID().uuidString.lowercased(),
            timestamp: ISO8601DateFormatter().string(from: Date())
        )
    }

    func makeRecord(_ draft: PrivateArticleDraft, site: String) throws -> [String: JSONValue] {
        let title = draft.title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty, !draft.markdown.isEmpty,
              !draft.markdown.contains("article-asset://"), !draft.markdown.contains("!["),
              title.utf8.count <= 1000, title.count <= 100,
              draft.markdown.utf8.count <= 100 * 1024 else {
            throw SocialWireError.badResponse("Enter a Title up to 100 Characters and Article Text up to 100 KB Without Inline Images.")
        }
        let rawPath = (draft.payload["path"]?.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let slug = title.lowercased().components(separatedBy: CharacterSet.alphanumerics.inverted)
            .filter { !$0.isEmpty }.joined(separator: "-")
        let path = rawPath.isEmpty ? slug : rawPath
        guard !path.isEmpty, !path.contains("?"), !path.contains("#"), !path.contains("\\"),
              !path.unicodeScalars.contains(where: { CharacterSet.whitespacesAndNewlines.contains($0) || CharacterSet.controlCharacters.contains($0) }),
              !path.split(separator: "/", omittingEmptySubsequences: false).contains(where: { $0 == "." || $0 == ".." }) else {
            throw SocialWireError.badResponse("Choose a Valid Article Path.")
        }
        var result: [String: JSONValue] = [
            "$type": .string("site.standard.document"), "site": .string(site),
            "title": .string(title), "path": .string("/" + path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))),
            "content": .object(["$type": .string("at.markpub.markdown"), "flavor": .string("gfm"),
                                "text": .object(["$type": .string("at.markpub.text"), "markdown": .string(draft.markdown)])]),
            "textContent": .string(draft.markdown)
        ]
        if let excerpt = draft.payload["excerpt"]?.string, !excerpt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            result["description"] = .string(excerpt.trimmingCharacters(in: .whitespacesAndNewlines))
        }
        if let tags = draft.payload["tags"]?.array, !tags.isEmpty { result["tags"] = .array(tags) }
        return result
    }
}
