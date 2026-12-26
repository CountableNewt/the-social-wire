import CryptoKit
import Foundation

/// Writes immutable, web-compatible article revisions in the viewer's personal Space.
@MainActor
struct PrivateArticleDraftWriter {
    let client: PersonalSpaceClient

    func create(id: String, mutation: String, timestamp: String, title: String, markdown: String, publicationURI: String, excerpt: String, path: String,
                cover: ArticleCover.Change = .keep, tags: [String]? = nil) async throws {
        var draft: [String: JSONValue] = [
            "id": .string(id), "title": .string(title), "markdown": .string(markdown),
            "excerpt": .string(excerpt), "path": .string(path), "tags": .array((tags ?? []).map(JSONValue.string)),
            "publicationUri": .string(publicationURI), "assets": .array([]),
            "createdAt": .string(timestamp), "updatedAt": .string(timestamp)
        ]
        var attachments: [JSONValue] = []
        try await apply(cover, id: id, payload: &draft, attachments: &attachments)
        try await store(id: id, revision: 1, mutation: mutation, timestamp: timestamp,
                        draft: .object(draft), attachments: attachments)
    }

    func update(_ original: PrivateArticleDraft, mutation: String, timestamp: String,
                title: String, markdown: String, publicationURI: String, excerpt: String, path: String,
                cover: ArticleCover.Change = .keep, tags: [String]? = nil) async throws {
        guard !original.isLocked, original.revision < 9_007_199_254_740_991 else {
            throw SocialWireError.badResponse("This Article Cannot Be Edited While Publishing or Scheduled.")
        }
        var payload = original.payload
        if let tags { payload["tags"] = .array(tags.map(JSONValue.string)) }
        payload["title"] = .string(title)
        payload["markdown"] = .string(markdown)
        payload["publicationUri"] = .string(publicationURI)
        payload["excerpt"] = .string(excerpt)
        payload["path"] = .string(path)
        payload["updatedAt"] = .string(timestamp)
        var attachments = original.attachments
        try await apply(cover, id: original.id, payload: &payload, attachments: &attachments)
        try await store(id: original.id, revision: original.revision + 1, mutation: mutation,
                        timestamp: timestamp, draft: .object(payload), attachments: attachments)
    }

    /// Claims the next immutable revision before any public write. A competing device
    /// can occupy this revision only once, causing the claim to fail verification.
    func claimPublication(_ original: PrivateArticleDraft, recordKey: String,
                          claimID: String, timestamp: String, isSchedule: Bool = false) async throws {
        guard !original.isLocked, original.revision < 9_007_199_254_740_991,
              UUID(uuidString: claimID) != nil,
              let createdAt = original.payload["createdAt"]?.string,
              try ArticlePublicationKey.make(draftID: original.id, createdAt: createdAt) == recordKey,
              !(original.payload["publicationUri"]?.string ?? "").isEmpty else {
            throw SocialWireError.badResponse("This Article Cannot Be Published.")
        }
        var payload = original.payload
        payload[isSchedule ? "scheduleRecordKey" : "publishingRecordKey"] = .string(recordKey)
        payload["publicationClaimId"] = .string(claimID)
        payload["updatedAt"] = .string(timestamp)
        try await store(id: original.id, revision: original.revision + 1, mutation: claimID,
                        timestamp: timestamp, draft: .object(payload), attachments: original.attachments)
    }

    func completeSchedule(_ claimed: PrivateArticleDraft, uri: String, mutation: String, timestamp: String) async throws {
        let prefix = "at://\(client.did)/at.skej.schedule/"
        let key = uri.dropFirst(prefix.count)
        guard claimed.revision < 9_007_199_254_740_991,
              let createdAt = claimed.payload["createdAt"]?.string,
              claimed.payload["scheduleRecordKey"] == .string(try ArticlePublicationKey.make(draftID: claimed.id, createdAt: createdAt)),
              UUID(uuidString: claimed.payload["publicationClaimId"]?.string ?? "") != nil,
              claimed.payload["scheduleUri"] == nil, uri.hasPrefix(prefix),
              PersonalSpaceClient.validRecordKey(String(key)) else {
            throw SocialWireError.badResponse("The Scheduled Article Could Not Be Verified.")
        }
        var payload = claimed.payload
        payload["scheduleUri"] = .string(uri)
        payload["updatedAt"] = .string(timestamp)
        try await store(id: claimed.id, revision: claimed.revision + 1, mutation: mutation,
                        timestamp: timestamp, draft: .object(payload), attachments: claimed.attachments)
    }

    func completePublication(_ claimed: PrivateArticleDraft, uri: String, mutation: String, timestamp: String) async throws {
        guard claimed.revision < 9_007_199_254_740_991,
              let key = claimed.payload["publishingRecordKey"]?.string,
              let claim = claimed.payload["publicationClaimId"]?.string,
              UUID(uuidString: claim) != nil,
              uri == "at://\(client.did)/site.standard.document/\(key)" else {
            throw SocialWireError.badResponse("The Publication Claim Could Not Be Verified.")
        }
        var payload = claimed.payload
        payload.removeValue(forKey: "publishingRecordKey")
        payload["publishedUri"] = .string(uri)
        payload["updatedAt"] = .string(timestamp)
        try await store(id: claimed.id, revision: claimed.revision + 1, mutation: mutation,
                        timestamp: timestamp, draft: .object(payload), attachments: claimed.attachments)
    }

    /// Persist only the revision key and random token, never the article or its images.
    /// The verified tombstone remains authoritative across launches.
    private var cleanupKey: String { "article-draft-cleanup.v1.\(client.did)" }

    private var pendingCleanup: [String: String] {
        get { UserDefaults.standard.dictionary(forKey: cleanupKey) as? [String: String] ?? [:] }
        nonmutating set { UserDefaults.standard.set(newValue, forKey: cleanupKey) }
    }

    var hasPendingCleanup: Bool { !pendingCleanup.isEmpty }

    func delete(_ original: PrivateArticleDraft) async throws {
        guard !original.isLocked, UUID(uuidString: original.id) != nil,
              (1..<9_007_199_254_740_991).contains(original.revision),
              let current = try await PrivateArticleDraftReader(client: client).drafts().first(where: { $0.id == original.id }),
              current.revision == original.revision, !current.isLocked,
              current.payload == original.payload, current.attachments == original.attachments else {
            throw SocialWireError.badResponse("The Draft Changed or Is Locked. Refresh Before Deleting.")
        }
        let revision = current.revision + 1
        let collection = "app.thesocialwire.articleDraftRevision"
        let key = "\(current.id):\(revision)"
        let mutation = UUID().uuidString.lowercased()
        let value: JSONValue = .object([
            "$type": .string(collection), "version": .number(1), "draftId": .string(current.id),
            "revision": .number(Double(revision)), "mutationId": .string(mutation),
            "updatedAt": .string(ISO8601DateFormatter().string(from: Date())), "deleted": .bool(true)
        ])
        pendingCleanup[mutation] = key
        try await createVerified(collection: collection, key: key, value: value)
        try await finishDeletion(key: key, mutation: mutation)
    }

    func retryCleanup() async throws {
        for (mutation, key) in pendingCleanup {
            try await finishDeletion(key: key, mutation: mutation)
        }
    }

    private func finishDeletion(key: String, mutation: String) async throws {
        let parts = key.split(separator: ":")
        guard parts.count == 2, UUID(uuidString: String(parts[0])) != nil,
              let revision = Int(parts[1]), (2...9_007_199_254_740_991).contains(revision),
              UUID(uuidString: mutation) != nil else {
            throw SocialWireError.badResponse("Invalid Draft Cleanup Request.")
        }
        let id = String(parts[0])
        let revisions = "app.thesocialwire.articleDraftRevision"
        guard let tombstone = try await client.getRecord(collection: revisions, rkey: key)?.value.object,
              tombstone["mutationId"] == .string(mutation) else {
            // An interrupted create or a competing write never authorizes cleanup.
            pendingCleanup.removeValue(forKey: mutation)
            throw SocialWireError.badResponse("The Deletion Was Not Confirmed. Refresh Your Drafts.")
        }
        guard tombstone["deleted"] == .bool(true), tombstone["draftId"] == .string(id),
              tombstone["revision"] == .number(Double(revision)), tombstone["version"] == .number(1),
              tombstone["sha256"] == nil, tombstone["byteLength"] == nil,
              let updated = tombstone["updatedAt"]?.string, DateFormatters.date(from: updated) != nil,
              try await client.getRecord(collection: revisions, rkey: "\(id):\(revision + 1)") == nil else {
            throw SocialWireError.badResponse("Could Not Verify the Draft Deletion.")
        }
        try await purgeChunks(id: id)
        pendingCleanup.removeValue(forKey: mutation)
    }

    private func purgeChunks(id: String) async throws {
        let collection = "app.thesocialwire.articleDraftChunk"
        var cursor: String?
        var seen = Set<String>()
        var keys: [String] = []
        // Validate the entire inventory before deleting anything so pagination stays stable.
        repeat {
            try Task.checkCancellation()
            let page = try await client.listRecords(collection: collection, cursor: cursor)
            for row in page.records {
                guard let key = row.uri.split(separator: "/").last.map(String.init), key.hasPrefix(id + ":") else { continue }
                guard let value = row.value.object, value["draftId"] == .string(id), value["version"] == .number(1),
                      let hash = value["sha256"]?.string, hash.utf8.count == 64,
                      hash.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }),
                      case let .number(part) = value["part"], part >= 0, part < 64, part.rounded() == part,
                      key == "\(id):\(hash):\(Int(part))" else {
                    throw SocialWireError.badResponse("Could Not Verify Draft File Ownership.")
                }
                keys.append(key)
            }
            cursor = page.cursor
            if let cursor, !seen.insert(cursor).inserted {
                throw SocialWireError.badResponse("The Draft File Inventory Repeated a Page.")
            }
        } while cursor != nil
        for key in keys {
            try Task.checkCancellation()
            do {
                try await client.deleteRecord(collection: collection, rkey: key)
            } catch let error as PersonalSpaceRequestError where error.code == "RecordNotFound" {}
            guard try await client.getRecord(collection: collection, rkey: key) == nil else {
                throw SocialWireError.badResponse("Some Draft Files Remain. Retry Cleanup.")
            }
        }
    }

    private func store(id: String, revision: Int, mutation: String, timestamp: String,
                       draft: JSONValue, attachments: [JSONValue]) async throws {
        let document: JSONValue = .object([
            "draftId": .string(id), "revision": .number(Double(revision)), "mutationId": .string(mutation),
            "updatedAt": .string(timestamp), "deleted": .bool(false),
            "draft": draft, "attachments": .array(attachments)
        ])
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        let payload = try encoder.encode(draft)
        guard payload.count <= 512 * 1024 else {
            throw SocialWireError.badResponse("This Article Draft Exceeds the Sync Size Limit.")
        }
        let data = try encoder.encode(document)
        guard data.count <= 2_097_152 else {
            throw SocialWireError.badResponse("The Draft and Its Attachment Metadata Exceed the Sync Size Limit.")
        }
        let sha = try await writeFile(id: id, data: data)
        let collection = revision == 1 ? "app.thesocialwire.articleDraftHead" : "app.thesocialwire.articleDraftRevision"
        let value: JSONValue = .object([
            "$type": .string(collection), "version": .number(1), "draftId": .string(id),
            "revision": .number(Double(revision)), "mutationId": .string(mutation), "updatedAt": .string(timestamp),
            "deleted": .bool(false), "sha256": .string(sha), "byteLength": .number(Double(data.count))
        ])
        let key = revision == 1 ? id : "\(id):\(revision)"
        try await createVerified(collection: collection, key: key, value: value)
    }

    private func apply(_ change: ArticleCover.Change, id: String, payload: inout [String: JSONValue],
                       attachments: inout [JSONValue]) async throws {
        switch change {
        case .keep: break
        case .remove:
            // The body or another revision may still refer to this image.
            payload.removeValue(forKey: "coverAssetId")
        case .replace(let cover):
            guard var assets = payload["assets"]?.array, assets.count < 200 else {
                throw SocialWireError.badResponse("An Article Can Have up to 200 Images.")
            }
            let hash = try await writeFile(id: id, data: cover.data)
            assets.append(cover.descriptor)
            attachments.append(cover.binding(hash: hash))
            payload["assets"] = .array(assets)
            payload["coverAssetId"] = .string(cover.id)
        }
    }

    private func writeFile(id: String, data: Data) async throws -> String {
        let sha = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        let chunks = "app.thesocialwire.articleDraftChunk"
        for offset in stride(from: 0, to: data.count, by: 32_768) {
            try Task.checkCancellation()
            let part = offset / 32_768
            let bytes = data[offset..<min(offset + 32_768, data.count)]
            let value: JSONValue = .object([
                "$type": .string(chunks), "version": .number(1), "draftId": .string(id),
                "sha256": .string(sha), "part": .number(Double(part)),
                "data": .string(bytes.base64EncodedString())
            ])
            try await createVerified(collection: chunks, key: "\(id):\(sha):\(part)", value: value)
        }
        return sha
    }

    private func createVerified(collection: String, key: String, value: JSONValue) async throws {
        do {
            _ = try await client.createRecord(collection: collection, rkey: key, record: value)
        } catch let error as PersonalSpaceRequestError where error.code == "RecordAlreadyExists" {
            // Verify an earlier attempt rather than replacing an immutable record.
        }
        guard try await client.getRecord(collection: collection, rkey: key)?.value == value else {
            throw SocialWireError.badResponse("The Article Draft Could Not Be Verified.")
        }
    }
}
