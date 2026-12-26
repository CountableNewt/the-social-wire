import CryptoKit
import Foundation

/// Reads the immutable article revisions shared with the web editor.
@MainActor
struct PrivateArticleDraftReader {
    let client: PersonalSpaceClient

    private let headCollection = "app.thesocialwire.articleDraftHead"
    private let revisionCollection = "app.thesocialwire.articleDraftRevision"
    private let chunkCollection = "app.thesocialwire.articleDraftChunk"
    private let maxRevision = 9_007_199_254_740_991

    func drafts() async throws -> [PrivateArticleDraft] {
        var cursor: String?
        var seenCursors = Set<String>()
        var seenIDs = Set<String>()
        var drafts: [PrivateArticleDraft] = []
        repeat {
            try Task.checkCancellation()
            let page = try await client.listRecords(collection: headCollection, cursor: cursor)
            for record in page.records {
                guard let head = record.value.object,
                      let id = head["draftId"]?.string,
                      UUID(uuidString: id) != nil,
                      record.uri.split(separator: "/").last.map(String.init) == id,
                      seenIDs.insert(id).inserted else { throw invalid }
                let base = try validate(head, id: id, collection: headCollection)
                let latest = try await latestPointer(id: id, base: base)
                if let draft = try await document(id: id, pointer: latest) {
                    drafts.append(draft)
                }
            }
            cursor = page.cursor
            if let cursor, !seenCursors.insert(cursor).inserted { throw invalid }
        } while cursor != nil
        return drafts.sorted { $0.updatedAt > $1.updatedAt }
    }

    private var invalid: SocialWireError {
        .badResponse("Could Not Verify The Private Article Draft.")
    }

    private func validate(_ value: [String: JSONValue], id: String, collection: String, revision: Int? = nil) throws -> [String: JSONValue] {
        guard value["$type"] == .string(collection), value["version"] == .number(1),
              value["draftId"] == .string(id),
              case let .number(number) = value["revision"],
              number >= 1, number <= Double(maxRevision), number.rounded() == number,
              revision.map({ number == Double($0) }) ?? true,
              UUID(uuidString: value["mutationId"]?.string ?? "") != nil,
              let date = value["updatedAt"]?.string, DateFormatters.date(from: date) != nil,
              case .bool = value["deleted"] else { throw invalid }
        return value
    }

    private func latestPointer(id: String, base: [String: JSONValue]) async throws -> [String: JSONValue] {
        guard case let .number(number) = base["revision"] else { throw invalid }
        let start = Int(number)
        var low = start
        var latest = base
        var step = 1
        while step <= maxRevision - start {
            let revision = start + step
            guard let row = try await client.getRecord(collection: revisionCollection, rkey: "\(id):\(revision)") else { break }
            guard let fields = row.value.object else { throw invalid }
            latest = try validate(fields, id: id, collection: revisionCollection, revision: revision)
            low = revision
            if step > (maxRevision - start) / 2 { step = maxRevision - start + 1; break }
            step *= 2
        }
        var high = min(maxRevision + 1, start + step)
        while high - low > 1 {
            let middle = low + (high - low) / 2
            if let row = try await client.getRecord(collection: revisionCollection, rkey: "\(id):\(middle)") {
                guard let fields = row.value.object else { throw invalid }
                latest = try validate(fields, id: id, collection: revisionCollection, revision: middle)
                low = middle
            } else {
                high = middle
            }
        }
        return latest
    }

    private func document(id: String, pointer: [String: JSONValue]) async throws -> PrivateArticleDraft? {
        if pointer["deleted"] == .bool(true) { return nil }
        let data = try await readFile(id: id, file: pointer)
        guard let object = try JSONDecoder().decode(JSONValue.self, from: data).object,
              object["draftId"] == .string(id), object["revision"] == pointer["revision"],
              object["mutationId"] == pointer["mutationId"], object["updatedAt"] == pointer["updatedAt"],
              object["deleted"] == .bool(false), let draft = object["draft"]?.object,
              draft["id"] == .string(id), let title = draft["title"]?.string,
              let markdown = draft["markdown"]?.string, let updatedAt = draft["updatedAt"]?.string,
              let attachments = object["attachments"]?.array,
              case let .number(revision) = pointer["revision"] else { throw invalid }
        return PrivateArticleDraft(id: id, title: title, markdown: markdown, updatedAt: updatedAt,
                                   revision: Int(revision), payload: draft, attachments: attachments)
    }

    func readFile(id: String, file: [String: JSONValue]) async throws -> Data {
        guard let hash = file["sha256"]?.string, hash.utf8.count == 64,
              hash.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }),
              case let .number(lengthValue) = file["byteLength"],
              lengthValue >= 1, lengthValue <= 2_097_152, lengthValue.rounded() == lengthValue else { throw invalid }
        let length = Int(lengthValue)
        var data = Data()
        for part in 0..<((length + 32_767) / 32_768) {
            guard let row = try await client.getRecord(collection: chunkCollection, rkey: "\(id):\(hash):\(part)"),
                  let fields = row.value.object,
                  fields["$type"] == .string(chunkCollection), fields["version"] == .number(1),
                  fields["draftId"] == .string(id), fields["sha256"] == .string(hash),
                  fields["part"] == .number(Double(part)), let encoded = fields["data"]?.string,
                  let bytes = Data(base64Encoded: encoded),
                  bytes.count == min(32_768, length - data.count) else { throw invalid }
            data.append(bytes)
        }
        let actualHash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        guard data.count == length, actualHash == hash else { throw invalid }
        return data
    }
}
