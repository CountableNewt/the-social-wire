import CryptoKit
import Foundation
import Testing
@testable import SocialWire

@Suite("Article Cover")
struct ArticleCoverTests {
    private var png: Data {
        Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=") ?? Data()
    }

    @Test("Article covers bind the selected local asset to the private image by its actual MIME type")
    func binding() throws {
        let data = png
        let cover = try ArticleCover(data: data, name: "example.jpeg")
        let descriptor = try #require(cover.descriptor.object)
        let binding = try #require(cover.binding(hash: "digest").object)
        let asset = try #require(binding["asset"]?.object)
        #expect(descriptor["id"] == binding["localAssetId"])
        #expect(descriptor["mimeType"] == .string("image/png"))
        #expect(descriptor["mimeType"] == asset["contentType"])
        #expect(asset["name"] == descriptor["name"])
        #expect(asset["sha256"] == .string("digest"))
        #expect(asset["byteLength"] == .number(Double(data.count)))
        #expect(asset["state"] == .string("ready"))
    }

    @Test("Corrupt or oversized cover images are rejected")
    func invalid() {
        #expect(throws: SocialWireError.self) { try ArticleCover(data: Data("not an image".utf8), name: "cover.png") }
        #expect(throws: SocialWireError.self) { try ArticleCover(data: Data(count: 1_000_001), name: "cover.png") }
    }

    @MainActor
    @Test("Only verified private chunks can become a public cover")
    func verifyCover() async throws {
        let did = "did:plc:viewer"
        let space = "at:space/\(did)/app.thesocialwire.personal/self"
        let id = "b37ff413-15bb-402a-873c-7183b0862628"
        let collection = "app.thesocialwire.articleDraftChunk"
        let hash = SHA256.hash(data: png).map { String(format: "%02x", $0) }.joined()
        let cover = try ArticleCover(data: png, name: "cover.png")
        let draft = PrivateArticleDraft(id: id, title: "Draft", markdown: "Body", updatedAt: "", revision: 1,
                                       payload: ["coverAssetId": .string(cover.id), "assets": .array([cover.descriptor])],
                                       attachments: [cover.binding(hash: hash)])
        var bytes = png
        let client = PersonalSpaceClient(did: did) { method, query, _ in
            let result: [String: JSONValue]
            if method == "com.atproto.space.getSpace" {
                result = ["space": .string(space), "policy": .object(["$type": .string("com.atproto.personalspace.policy")])]
            } else {
                #expect(method == "com.atproto.space.getRecord")
                #expect(query["collection"] == collection)
                let key = "\(id):\(hash):0"
                #expect(query["rkey"] == key)
                result = [
                    "uri": .string("\(space)/\(did)/\(collection)/\(key)"), "cid": .string("cid"),
                    "value": .object(["$type": .string(collection), "version": .number(1), "draftId": .string(id),
                                      "sha256": .string(hash), "part": .number(0), "data": .string(bytes.base64EncodedString())])
                ]
            }
            let url = try #require(URL(string: "https://pds.example"))
            let http = try #require(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
            return (try JSONEncoder().encode(result), http)
        }
        let reader = PrivateArticleDraftReader(client: client)
        let loaded = try await ArticleCover.load(draft, reader: reader)
        #expect(loaded?.data == png)
        bytes[0] ^= 1
        await #expect(throws: SocialWireError.self) { _ = try await ArticleCover.load(draft, reader: reader) }
    }
}
