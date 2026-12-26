import Foundation
import Testing
@testable import SocialWire

@Suite("Private article drafts")
@MainActor
struct PrivateArticleDraftTests {
    @Test("Draft revisions round trip and reject competing edits")
    func revisions() async throws {
        let did = "did:plc:viewer"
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
        let stamp = "2026-12-01T12:00:00Z"
        let mutation = "5a4d7fb4-e1ae-4c6d-9155-417fe78aeb1c"
        try await writer.create(id: id, mutation: mutation, timestamp: stamp, title: "Original",
                                markdown: "Text", publicationURI: "", excerpt: "Summary", path: "/article")
        try await writer.create(id: id, mutation: mutation, timestamp: stamp, title: "Original",
                                markdown: "Text", publicationURI: "", excerpt: "Summary", path: "/article")
        let original = try #require(try await reader.drafts().first)
        #expect(original.revision == 1)
        #expect(original.payload["excerpt"] == .string("Summary"))
        let nextMutation = "11111111-2222-4333-8444-555555555555"
        try await writer.update(original, mutation: nextMutation, timestamp: stamp, title: "Edited",
                                markdown: "New", publicationURI: "", excerpt: "Summary", path: "/article")
        let updated = try #require(try await reader.drafts().first)
        #expect(updated.revision == 2)
        #expect(updated.title == "Edited")
        #expect(updated.payload["path"] == .string("/article"))
        await #expect(throws: SocialWireError.self) {
            try await writer.update(original, mutation: mutation, timestamp: stamp, title: "Conflict",
                                    markdown: "Other", publicationURI: "", excerpt: "", path: "")
        }
        let head = try #require(records["\(space)/\(did)/app.thesocialwire.articleDraftRevision/\(id):2"]?.object)
        let sha = try #require(head["sha256"]?.string)
        records.removeValue(forKey: "\(space)/\(did)/app.thesocialwire.articleDraftChunk/\(id):\(sha):0")
        await #expect(throws: SocialWireError.self) { _ = try await reader.drafts() }
    }
}
