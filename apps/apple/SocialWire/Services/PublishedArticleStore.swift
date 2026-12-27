import Foundation
import ReadStateCore

@MainActor
struct PublishedArticleStore {
    let xrpc: XRPCClient
    let viewer: String

    func list() async throws -> [PublishedArticle] {
        let publications = try await records(PublishedArticle.publication)
        let byURI = Dictionary(uniqueKeysWithValues: publications.map { ($0.uri, $0) })
        let documents = try await records(PublishedArticle.document)
        return documents.map { document in
            let site = document.value.object?["site"]?.string
            return PublishedArticle(documentRecord: document, publicationRecord: site.flatMap { byURI[$0] })
        }.sorted { $0.publishedAt > $1.publishedAt }
    }

    private func records(_ collection: String) async throws -> [RepoRecord<JSONValue>] {
        var cursor: String?
        var cursors = Set<String>()
        var seen = Set<String>()
        var result: [RepoRecord<JSONValue>] = []
        repeat {
            try Task.checkCancellation()
            guard xrpc.currentViewerDID == viewer else { throw ReadStateSyncFailure.accountChanged }
            let page: ListRecordsResponse<JSONValue> = try await xrpc.listRecords(
                repo: viewer, collection: collection, cursor: cursor, authorized: true
            )
            guard xrpc.currentViewerDID == viewer else { throw ReadStateSyncFailure.accountChanged }
            for record in page.records {
                _ = try PublishedArticle.key(record, viewer: viewer, collection: collection)
                guard seen.insert(record.uri).inserted else {
                    throw SocialWireError.badResponse("The article list changed. Refresh to try again.")
                }
                result.append(record)
            }
            cursor = page.cursor
            if let cursor, !cursors.insert(cursor).inserted {
                throw SocialWireError.badResponse("Article pagination did not advance.")
            }
        } while cursor != nil
        return result
    }

    private func verify(_ record: RepoRecord<JSONValue>, collection: String) async throws {
        let key = try PublishedArticle.key(record, viewer: viewer, collection: collection)
        let current: RepoRecord<JSONValue>? = try await xrpc.authorizedRepoGetRecord(
            collection: collection, rkey: key, expectedViewer: viewer
        )
        guard current == record else {
            throw SocialWireError.badResponse("The article or publication changed elsewhere. Refresh before trying again.")
        }
    }

    func update(_ article: PublishedArticle, edit: PublishedArticleEdit) async throws {
        try await apply(article, replacement: edit.record(for: article, now: Date()))
    }

    func delete(_ article: PublishedArticle) async throws {
        try await apply(article, replacement: nil)
    }

    private func apply(_ article: PublishedArticle, replacement: JSONValue?) async throws {
        guard article.canDelete else { throw SocialWireError.badResponse("Pckt does not support external editors.") }
        // Snapshot the repo before checking document, publication and wrapper revisions.
        let data = try await xrpc.socialPDSGetData(
            method: "com.atproto.sync.getLatestCommit", query: ["did": viewer], expectedViewer: viewer
        )
        guard let commit = try JSONDecoder().decode(JSONValue.self, from: data).object?["cid"]?.string,
              !commit.isEmpty else { throw SocialWireError.badResponse("Could not verify the repository revision.") }
        try await verify(article.documentRecord, collection: PublishedArticle.document)
        if let publication = article.publicationRecord {
            try await verify(publication, collection: PublishedArticle.publication)
        } else {
            let publications = try await records(PublishedArticle.publication)
            guard !publications.contains(where: { $0.uri == article.fields["site"]?.string }) else {
                throw SocialWireError.badResponse("The publication changed. Refresh before trying again.")
            }
        }
        let wrappers = try await records(PublishedArticle.wrapper).filter {
            $0.value.object?["document"]?.object?["uri"] == .string(article.id)
        }
        let writes = try Self.writes(article, viewer: viewer, replacement: replacement, wrappers: wrappers)
        let request: JSONValue = .object(["repo": .string(viewer), "writes": .array(writes), "swapCommit": .string(commit)])
        try Task.checkCancellation()
        let response = try await xrpc.socialPDSPostData(
            method: "com.atproto.repo.applyWrites", body: JSONEncoder().encode(request), expectedViewer: viewer
        )
        let results = try JSONDecoder().decode(JSONValue.self, from: response).object?["results"]?.array
        guard let results, results.count == writes.count else {
            throw SocialWireError.badResponse("The change could not be confirmed. Refresh before retrying.")
        }
        if let wrapper = writes.dropFirst().first,
           let documentCID = wrapper.object?["value"]?.object?["document"]?.object?["cid"],
           results.first?.object?["cid"] != documentCID {
            throw SocialWireError.badResponse("The Offprint revision could not be confirmed. Refresh before retrying.")
        }
        for (result, write) in zip(results, writes) {
            let operation = replacement == nil ? "delete" : "update"
            guard result.object?["$type"] == .string("com.atproto.repo.applyWrites#\(operation)Result") else {
                throw SocialWireError.badResponse("The change could not be confirmed. Refresh before retrying.")
            }
            if replacement != nil {
                guard let collection = write.object?["collection"]?.string, let key = write.object?["rkey"]?.string,
                      result.object?["uri"] == .string("at://\(viewer)/\(collection)/\(key)"),
                      result.object?["cid"]?.string?.isEmpty == false else {
                    throw SocialWireError.badResponse("The update could not be confirmed. Refresh before retrying.")
                }
            }
        }
    }

    static func writes(_ article: PublishedArticle, viewer: String, replacement: JSONValue?,
                       wrappers: [RepoRecord<JSONValue>]) throws -> [JSONValue] {
        func write(_ record: RepoRecord<JSONValue>, collection: String, value: JSONValue?) throws -> JSONValue {
            let key = try PublishedArticle.key(record, viewer: viewer, collection: collection)
            let action = value == nil ? "delete" : "update"
            var fields: [String: JSONValue] = [
                "$type": .string("com.atproto.repo.applyWrites#\(action)"),
                "collection": .string(collection), "rkey": .string(key)
            ]
            fields["value"] = value
            return .object(fields)
        }
        var writes = [try write(article.documentRecord, collection: PublishedArticle.document, value: replacement)]
        guard replacement == nil || !article.requiresWrapper || !wrappers.isEmpty else {
            throw SocialWireError.badResponse("The Offprint article reference is missing.")
        }
        for wrapper in wrappers {
            guard var fields = wrapper.value.object, var ref = fields["document"]?.object,
                  ref["uri"] == .string(article.id), ref["cid"]?.string == article.documentRecord.cid else {
                throw SocialWireError.badResponse("The Offprint article reference has changed. Refresh before trying again.")
            }
            if let replacement {
                let json = try JSONEncoder().encode(replacement)
                guard json.count <= ReadStateValidation.maximumRecordBytes else {
                    throw SocialWireError.badResponse("This article is too large to update its Offprint reference here.")
                }
                ref["cid"] = .string(try ReadStateRecordCID.cid(json: json))
                fields["document"] = .object(ref)
            }
            writes.append(try write(wrapper, collection: PublishedArticle.wrapper, value: replacement == nil ? nil : .object(fields)))
        }
        return writes
    }
}
