import Foundation
import Testing
@testable import SocialWire

@Suite("Private article deletion")
@MainActor
struct PrivateArticleDeletionTests {
    @Test("Deletion requires a verified tombstone and cleanup affects only that draft")
    func deletion() async throws {
        let did = "did:plc:" + UUID().uuidString.lowercased().replacingOccurrences(of: "-", with: "")
        defer { UserDefaults.standard.removeObject(forKey: "article-draft-cleanup.v1.\(did)") }
        @MainActor final class TransportState { var holdDeletes = true }
        let state = TransportState()
        var deleteAttempts = 0
        let space = "at:space/\(did)/app.thesocialwire.personal/self"
        var records: [String: JSONValue] = [:]
        let client = PersonalSpaceClient(did: did) { method, query, body in
            var status = 200
            var response: [String: JSONValue] = [:]
            let fields = try body.map { try JSONDecoder().decode([String: JSONValue].self, from: $0) }
            switch method {
            case "com.atproto.space.getSpace":
                response = ["space": .string(space), "policy": .object(["$type": .string("com.atproto.personalspace.policy")])]
            case "com.atproto.space.listRecords":
                let collection = try #require(query["collection"])
                let prefix = "\(space)/\(did)/\(collection)/"
                let rows = records.filter { $0.key.hasPrefix(prefix) }.map { uri, value in
                    JSONValue.object(["uri": .string(uri), "cid": .string("cid"),
                                      "collection": .string(collection),
                                      "rkey": .string(String(uri.dropFirst(prefix.count))), "value": value])
                }
                response = ["records": .array(rows)]
            case "com.atproto.space.getRecord", "com.atproto.space.createRecord":
                let collection = try #require(query["collection"] ?? fields?["collection"]?.string)
                let key = try #require(query["rkey"] ?? fields?["rkey"]?.string)
                let uri = "\(space)/\(did)/\(collection)/\(key)"
                if method.hasSuffix("createRecord") {
                    if records[uri] != nil {
                        status = 400
                        response = ["error": .string("RecordAlreadyExists")]
                    } else {
                        records[uri] = try #require(fields?["record"])
                        response = ["uri": .string(uri), "cid": .string("cid")]
                    }
                } else if let value = records[uri] {
                    response = ["uri": .string(uri), "cid": .string("cid"), "value": value]
                } else {
                    status = 400
                    response = ["error": .string("RecordNotFound")]
                }
            case "com.atproto.space.deleteRecord":
                let collection = try #require(fields?["collection"]?.string)
                let key = try #require(fields?["rkey"]?.string)
                #expect(collection == "app.thesocialwire.articleDraftChunk")
                deleteAttempts += 1
                if !state.holdDeletes { records.removeValue(forKey: "\(space)/\(did)/\(collection)/\(key)") }
            default:
                Issue.record("Unexpected method: \(method)")
                status = 500
            }
            let url = try #require(URL(string: "https://pds.example"))
            let http = try #require(HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil))
            return (try JSONEncoder().encode(response), http)
        }
        let writer = PrivateArticleDraftWriter(client: client)
        let reader = PrivateArticleDraftReader(client: client)
        let id = "b37ff413-15bb-402a-873c-7183b0862628"
        let other = "5388e4e4-d177-432b-97a3-f28cc58ce135"
        let stamp = "2026-12-01T12:00:00Z"
        for key in [id, other] {
            try await writer.create(id: key, mutation: UUID().uuidString, timestamp: stamp, title: "Original",
                                    markdown: "Text", publicationURI: "at://example", excerpt: "", path: "", tags: ["tag"])
        }
        let original = try #require(try await reader.drafts().first(where: { $0.id == id }))
        try await writer.update(original, mutation: UUID().uuidString, timestamp: stamp, title: "Edited",
                                markdown: "New", publicationURI: "at://example", excerpt: "", path: "")
        await #expect(throws: SocialWireError.self) { try await writer.delete(original) }
        let latest = try #require(try await reader.drafts().first(where: { $0.id == id }))
        #expect(latest.payload["tags"] == .array([.string("tag")]))
        #expect(deleteAttempts == 0)
        let prefix = "\(space)/\(did)/app.thesocialwire.articleDraftChunk/"
        let foreign = records.filter { $0.key.hasPrefix(prefix + other + ":") }
        #expect(!foreign.isEmpty)
        await #expect(throws: SocialWireError.self) { try await writer.delete(latest) }
        #expect(deleteAttempts == 1)
        #expect(writer.hasPendingCleanup)
        let pointer = try #require(records["\(space)/\(did)/app.thesocialwire.articleDraftRevision/\(id):3"]?.object)
        #expect(pointer["deleted"] == .bool(true))
        #expect(pointer["byteLength"] == nil)
        #expect(pointer["sha256"] == nil)
        state.holdDeletes = false
        try await PrivateArticleDraftWriter(client: client).retryCleanup()
        #expect(!writer.hasPendingCleanup)
        #expect(records.filter { $0.key.hasPrefix(prefix + other + ":") } == foreign)
        #expect(!records.keys.contains { $0.hasPrefix(prefix + id + ":") })
        let remaining = try await reader.drafts()
        #expect(remaining.map(\.id) == [other])
        let draft = try #require(remaining.first)
        try await writer.claimPublication(draft, recordKey: ArticlePublicationKey.make(draftID: other, createdAt: stamp),
                                          claimID: UUID().uuidString, timestamp: stamp, isSchedule: true)
        let locked = try #require(try await reader.drafts().first)
        await #expect(throws: SocialWireError.self) { try await writer.delete(locked) }
        await #expect(throws: SocialWireError.self) {
            try await writer.completeSchedule(locked, uri: "at://did:plc:other/at.skej.schedule/test",
                                              mutation: UUID().uuidString, timestamp: stamp)
        }
        let uri = "at://\(did)/at.skej.schedule/test"
        try await writer.completeSchedule(locked, uri: uri, mutation: UUID().uuidString, timestamp: stamp)
        let scheduled = try #require(try await reader.drafts().first)
        #expect(scheduled.payload["scheduleUri"] == .string(uri))
        #expect(scheduled.payload["scheduleRecordKey"] == locked.payload["scheduleRecordKey"])
        await #expect(throws: SocialWireError.self) { try await writer.delete(scheduled) }
        #expect(!writer.hasPendingCleanup)
    }
}
