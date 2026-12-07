import CryptoKit
import Foundation

/// Imports the immutable draft head, its JSON document, and ready attachments in the format used by the web editor.
@MainActor
struct ArticleDraftSpaceMigration {
    let client: PersonalSpaceClient
    let request: (_ method: String, _ query: [String: String], _ body: Data?) async throws -> Data

    private func page(limit: Int, cursor: String? = nil) async throws -> (drafts: [JSONValue], cursor: String?) {
        var query = ["limit": String(limit)]
        if let cursor { query["cursor"] = cursor }
        let data = try await request("app.thesocialwire.articleDraft.list", query, nil)
        let envelope = try JSONDecoder().decode([String: JSONValue].self, from: data)
        guard let drafts = envelope["drafts"]?.array, drafts.count <= limit,
              envelope["cursor"] == nil || UUID(uuidString: envelope["cursor"]?.string ?? "") != nil else { throw invalidDraft }
        return (drafts, envelope["cursor"]?.string)
    }

    func hasFrozenDrafts() async throws -> Bool {
        let data = try await request("app.thesocialwire.articleDraft.beginSpaceMigration", [:], Data("{}".utf8))
        guard try JSONDecoder().decode([String: JSONValue].self, from: data)["legacyWritesFrozen"] == .bool(true) else { throw invalidDraft }
        let first = try await page(limit: 1)
        return !first.drafts.isEmpty || first.cursor != nil
    }

    func importFrozenDrafts() async throws {
        var cursor: String?, seen = Set<String>(), ids = Set<String>()
        repeat {
            let result = try await page(limit: 20, cursor: cursor)
            for row in result.drafts {
                guard let doc = row.object, let id = doc["draftId"]?.string, UUID(uuidString: id) != nil,
                      ids.insert(id).inserted else { throw invalidDraft }
                try await importDocument(row, doc: doc, id: id)
            }
            cursor = result.cursor
            if let cursor, !seen.insert(cursor).inserted { throw invalidDraft }
        } while cursor != nil
    }

    private let invalidDraft = SocialWireError.badResponse("Could Not Verify The Original Article Draft. Retry Migration.")

    private func importDocument(_ row: JSONValue, doc: [String: JSONValue], id: String) async throws {
        let head = "app.thesocialwire.articleDraftHead"
        guard case let .number(revision) = doc["revision"], revision >= 1, revision <= 9_007_199_254_740_991, revision == revision.rounded(),
              let mutation = doc["mutationId"]?.string, UUID(uuidString: mutation) != nil,
              let updatedAt = doc["updatedAt"]?.string, DateFormatters.date(from: updatedAt) != nil,
              case let .bool(deleted) = doc["deleted"], let attachments = doc["attachments"]?.array else { throw invalidDraft }
        var pointer: [String: JSONValue] = ["$type": .string(head), "version": .number(1), "draftId": .string(id),
            "revision": .number(revision), "mutationId": .string(mutation), "updatedAt": .string(updatedAt), "deleted": .bool(deleted)]
        if deleted {
            guard doc["draft"] == nil, attachments.isEmpty else { throw invalidDraft }
        } else {
            guard let draft = doc["draft"]?.object, draft["id"] == .string(id),
                  let assets = draft["assets"]?.array, assets.count == attachments.count else { throw invalidDraft }
            // The editor hashes JSON.stringify on recursively sorted keys. Draft schema keys are ASCII
            // and numeric fields are integers. Preserve literal slashes and Unicode in its content.
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
            let data = try encoder.encode(row)
            guard data.count <= 2 * 1024 * 1024 else { throw invalidDraft }
            let sha = Self.hash(data)
            pointer["sha256"] = .string(sha)
            pointer["byteLength"] = .number(Double(data.count))
            if let existing = try await client.getRecord(collection: head, rkey: id) {
                guard existing.value == .object(pointer) else { throw invalidDraft }
                // Later private revisions may have tombstoned this draft and removed its bytes.
                // An accepted immutable head already verifies which frozen source was imported.
                if try await hasLaterRevision(id: id, revision: revision) { return }
            }
            var ids = Set<String>()
            for attachment in attachments {
                guard let binding = attachment.object, let local = binding["localAssetId"]?.string,
                      ids.insert(local).inserted, let asset = binding["asset"]?.object,
                      let assetId = asset["assetId"]?.string, UUID(uuidString: assetId) != nil, asset["state"] == .string("ready"),
                      assets.contains(where: { $0.object?["id"] == .string(local) && $0.object?["mimeType"] == asset["contentType"] }),
                      case let .number(length) = asset["byteLength"], length == length.rounded(), length > 0, length <= 1_000_000,
                      let sha = asset["sha256"]?.string else { throw invalidDraft }
                if try await verifiedBytes(id: id, sha: sha, length: Int(length)) != nil { continue }
                let bytes = try await request("app.thesocialwire.socialDraft.getAttachment", ["assetId": assetId], nil)
                guard Double(bytes.count) == length, Self.hash(bytes) == sha else { throw invalidDraft }
                try await storeFile(bytes, id: id, sha: sha)
            }
            try await storeFile(data, id: id, sha: sha)
        }
        try await verifyOrCreate(collection: head, key: id, value: .object(pointer))
    }

    /// A deleted draft has intentionally purged its files. A live successor must still have a
    /// readable document and every bound attachment before its frozen legacy source is accepted.
    private func hasLaterRevision(id: String, revision: Double) async throws -> Bool {
        func pointer(_ number: Int) async throws -> [String: JSONValue]? {
            let key = "\(id):\(number)"
            guard let row = try await client.getRecord(collection: "app.thesocialwire.articleDraftRevision", rkey: key) else { return nil }
            guard let fields = row.value.object, fields["draftId"] == .string(id), fields["revision"] == .number(Double(number)),
                  fields["version"] == .number(1), case .bool = fields["deleted"],
                  UUID(uuidString: fields["mutationId"]?.string ?? "") != nil else { throw invalidDraft }
            return fields
        }
        let base = Int(revision)
        var low = base + 1
        guard var latest = try await pointer(low) else { return false }
        var step = 2
        while base + step <= 9_007_199_254_740_991, let candidate = try await pointer(base + step) {
            low = base + step
            latest = candidate
            step *= 2
        }
        var high = min(base + step, 9_007_199_254_740_992)
        while high - low > 1 {
            let middle = low + (high - low) / 2
            if let candidate = try await pointer(middle) { low = middle; latest = candidate }
            else { high = middle }
        }
        if latest["deleted"] == .bool(true) { return true }
        guard let sha = latest["sha256"]?.string, case let .number(length) = latest["byteLength"],
              length > 0, length <= 2 * 1024 * 1024, length == length.rounded(),
              let bytes = try await verifiedBytes(id: id, sha: sha, length: Int(length)),
              let doc = try JSONDecoder().decode(JSONValue.self, from: bytes).object,
              doc["draftId"] == .string(id), doc["revision"] == latest["revision"], doc["mutationId"] == latest["mutationId"],
              doc["updatedAt"] == latest["updatedAt"], doc["deleted"] == .bool(false),
              let assets = doc["attachments"]?.array else { throw invalidDraft }
        for binding in assets {
            guard let asset = binding.object?["asset"]?.object, let sha = asset["sha256"]?.string,
                  case let .number(length) = asset["byteLength"], length > 0, length <= 1_000_000, length == length.rounded(),
                  try await verifiedBytes(id: id, sha: sha, length: Int(length)) != nil else { throw invalidDraft }
        }
        return true
    }

    private func verifiedBytes(id: String, sha: String, length: Int) async throws -> Data? {
        guard sha.utf8.count == 64, sha.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else { throw invalidDraft }
        var bytes = Data()
        for part in 0..<((length + 32_767) / 32_768) {
            guard let row = try await client.getRecord(collection: "app.thesocialwire.articleDraftChunk", rkey: "\(id):\(sha):\(part)") else { return nil }
            guard let fields = row.value.object, fields["version"] == .number(1), fields["part"] == .number(Double(part)),
                  fields["draftId"] == .string(id), fields["sha256"] == .string(sha),
                  let text = fields["data"]?.string, let chunk = Data(base64Encoded: text),
                  chunk.count == min(32_768, length - bytes.count) else { throw invalidDraft }
            bytes.append(chunk)
        }
        guard bytes.count == length, Self.hash(bytes) == sha else { throw invalidDraft }
        return bytes
    }

    private static func hash(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    private func storeFile(_ file: Data, id: String, sha: String) async throws {
        let chunkSize = 32 * 1024, collection = "app.thesocialwire.articleDraftChunk"
        for offset in stride(from: 0, to: file.count, by: chunkSize) {
            let part = offset / chunkSize
            let chunk = file[offset..<min(offset + chunkSize, file.count)]
            let value: JSONValue = .object(["$type": .string(collection), "version": .number(1),
                "draftId": .string(id), "sha256": .string(sha), "part": .number(Double(part)),
                "data": .string(chunk.base64EncodedString())])
            try await verifyOrCreate(collection: collection, key: "\(id):\(sha):\(part)", value: value)
        }
    }

    private func verifyOrCreate(collection: String, key: String, value: JSONValue) async throws {
        var existing = try await client.getRecord(collection: collection, rkey: key)
        if existing == nil {
            do { _ = try await client.createRecord(collection: collection, rkey: key, record: value) }
            catch let error as PersonalSpaceRequestError where error.code == "RecordAlreadyExists" { }
            existing = try await client.getRecord(collection: collection, rkey: key)
        }
        guard existing?.value == value else { throw invalidDraft }
    }
}
