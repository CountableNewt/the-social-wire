import CryptoKit
import Foundation
import Testing
@testable import SocialWire

@Suite("Automatic Personal Spaces")
@MainActor
struct PersonalSpaceClientTests {
    private let did = "did:plc:viewer"
    private let collection = "app.thesocialwire.preferences"
    private var space: String { "at:space/\(did)/app.thesocialwire.personal/self" }

    private final class Fixture {
        var replies: [(String, Int, [String: JSONValue])]
        var methods: [String] = []
        var bodies: [[String: JSONValue]] = []
        init(_ replies: [(String, Int, [String: JSONValue])]) { self.replies = replies }
        func request(_ method: String, query: [String: String], body: Data?) throws -> (Data, HTTPURLResponse) {
            methods.append(method)
            if let body { bodies.append(try JSONDecoder().decode([String: JSONValue].self, from: body)) }
            let reply = replies.removeFirst()
            #expect(method == reply.0)
            return (try JSONEncoder().encode(reply.2), HTTPURLResponse(url: URL(string: "https://pds.example/xrpc/\(method)")!, statusCode: reply.1, httpVersion: nil, headerFields: nil)!)
        }
    }

    private var opened: [String: JSONValue] { ["space": .string(space), "policy": .object(["$type": .string("com.atproto.personalspace.policy")])] }
    private func envelope(value: JSONValue, privateRecord: Bool = true) -> [String: JSONValue] {
        ["uri": .string(privateRecord ? "\(space)/\(did)/\(collection)/self" : "at://\(did)/\(collection)/self"), "cid": .string("cid"), "value": value]
    }
    private var preferences: JSONValue { .object(["$type": .string(collection), "createdAt": .string("now"), "updatedAt": .string("now")]) }
    private func client(_ fixture: Fixture) -> PersonalSpaceClient {
        PersonalSpaceClient(did: did) { method, query, body in try fixture.request(method, query: query, body: body) }
    }

    @Test("Only an exact unsupported response enables public fallback")
    func unsupported() async throws {
        let fixture = Fixture([("com.atproto.space.getSpace", 501, ["error": .string("MethodNotImplemented")])])
        let result = try await client(fixture).getMigratedRecord(collection: collection, rkey: "self")
        #expect(!result.supported)
        #expect(fixture.methods == ["com.atproto.space.getSpace"])
    }

    @Test("Outages, missing consent, and generic 404 never downgrade to public")
    func noDowngrade() async {
        for (status, code) in [(503, "Unavailable"), (403, "InsufficientScope"), (404, "NotFound")] {
            let fixture = Fixture([("com.atproto.space.getSpace", status, ["error": .string(code)])])
            await #expect(throws: PersonalSpaceRequestError.self) {
                try await client(fixture).getMigratedRecord(collection: collection, rkey: "self")
            }
            #expect(fixture.methods.count == 1)
        }
    }

    @Test("A new personal singleton is created with the account-only policy")
    func createSpace() async throws {
        let fixture = Fixture([
            ("com.atproto.space.getSpace", 400, ["error": .string("SpaceNotFound")]),
            ("com.atproto.space.createSpace", 200, [:]),
            ("com.atproto.space.getSpace", 200, opened),
        ])
        #expect(try await client(fixture).ensure() == space)
        #expect(fixture.bodies.first?["policy"]?.object?["$type"]?.string == "com.atproto.personalspace.policy")
    }

    @Test("A public singleton is copied and verified automatically")
    func migration() async throws {
        let fixture = Fixture([
            ("com.atproto.space.getSpace", 200, opened),
            ("com.atproto.space.getRecord", 400, ["error": .string("RecordNotFound")]),
            ("com.atproto.repo.getRecord", 200, envelope(value: preferences, privateRecord: false)),
            ("com.atproto.space.getRecord", 400, ["error": .string("RecordNotFound")]),
            ("com.atproto.space.createRecord", 200, [:]),
            ("com.atproto.space.getRecord", 200, envelope(value: preferences)),
            ("com.atproto.repo.deleteRecord", 200, [:]),
        ])
        let result = try await client(fixture).getMigratedRecord(collection: collection, rkey: "self")
        #expect(result.supported)
        #expect(result.record?.value == preferences)
        #expect(result.record?.uri == "\(space)/\(did)/\(collection)/self")
        #expect(fixture.bodies.first?["record"] == preferences)
    }

    @Test("Existing private data stays authoritative during cleanup")
    func privateWins() async throws {
        let fixture = Fixture([
            ("com.atproto.space.getSpace", 200, opened),
            ("com.atproto.space.getRecord", 200, envelope(value: preferences)),
            ("com.atproto.repo.getRecord", 400, ["error": .string("RecordNotFound")]),
        ])
        #expect(try await client(fixture).getMigratedRecord(collection: collection, rkey: "self").record?.value == preferences)
        #expect(!fixture.methods.contains("com.atproto.space.createRecord"))
    }

    @Test("Spaces with a different authority or policy are rejected")
    func policyValidation() async {
        for payload in [
            ["space": JSONValue.string(space), "policy": .object(["$type": .string("com.example.publicPolicy")])],
            ["space": JSONValue.string("at:space/did:plc:other/app.thesocialwire.personal/self"), "policy": .object(["$type": .string("com.atproto.personalspace.policy")])],
        ] {
            let fixture = Fixture([("com.atproto.space.getSpace", 200, payload)])
            await #expect(throws: (any Error).self) { try await client(fixture).ensure() }
        }
    }

    @Test("A foreign private record URI is rejected")
    func ownership() async {
        var foreign = envelope(value: preferences)
        foreign["uri"] = .string("\(space)/did:plc:other/\(collection)/self")
        let fixture = Fixture([("com.atproto.space.getSpace", 200, opened), ("com.atproto.space.getRecord", 200, foreign)])
        await #expect(throws: (any Error).self) { try await client(fixture).getMigratedRecord(collection: collection, rkey: "self") }
    }
    @Test("A differing legacy value is archived before conditional public deletion")
    func archiveLegacyConflict() async throws {
        let newer: JSONValue = .object(["$type": .string(collection), "createdAt": .string("now"), "updatedAt": .string("later")])
        let publicURI = "at://\(did)/\(collection)/self"
        let archiveKey = SHA256.hash(data: Data((publicURI + "\n" + "cid").utf8))
            .map { String(format: "%02x", $0) }.joined()
        let archiveURI = "\(space)/\(did)/app.thesocialwire.migrationRecord/\(archiveKey)"
        let archive: JSONValue = .object([
            "$type": .string("app.thesocialwire.migrationRecord"),
            "source": .object(["uri": .string(publicURI), "cid": .string("cid")]), "value": preferences,
        ])
        let fixture = Fixture([
            ("com.atproto.space.getSpace", 200, opened),
            ("com.atproto.space.getRecord", 200, envelope(value: newer)),
            ("com.atproto.repo.getRecord", 200, envelope(value: preferences, privateRecord: false)),
            ("com.atproto.space.createRecord", 200, ["uri": .string(archiveURI), "cid": .string("archiveCID")]),
            ("com.atproto.space.getRecord", 200, ["uri": .string(archiveURI), "cid": .string("archiveCID"), "value": archive]),
            ("com.atproto.repo.deleteRecord", 200, [:]),
        ])
        let result = try await client(fixture).getMigratedRecord(collection: collection, rkey: "self")
        #expect(result.record?.value == newer)
        #expect(fixture.bodies.first?["record"] == archive)
        #expect(fixture.bodies.last?["swapRecord"]?.string == "cid")
    }

    @Test("A failed copy verification never removes the public source")
    func verificationFailure() async {
        let changed: JSONValue = .object(["$type": .string(collection), "updatedAt": .string("different")])
        let fixture = Fixture([
            ("com.atproto.space.getSpace", 200, opened),
            ("com.atproto.space.getRecord", 400, ["error": .string("RecordNotFound")]),
            ("com.atproto.repo.getRecord", 200, envelope(value: preferences, privateRecord: false)),
            ("com.atproto.space.getRecord", 400, ["error": .string("RecordNotFound")]),
            ("com.atproto.space.createRecord", 200, [:]),
            ("com.atproto.space.getRecord", 200, envelope(value: changed)),
        ])
        await #expect(throws: (any Error).self) { try await client(fixture).getMigratedRecord(collection: collection, rkey: "self") }
        #expect(!fixture.methods.contains("com.atproto.repo.deleteRecord"))
    }

    @Test("Only missing local cleanup grants leave private reads usable with a notice")
    func pendingCleanup() async throws {
        let fixture = Fixture([
            ("com.atproto.space.getSpace", 200, opened),
            ("com.atproto.space.getRecord", 200, envelope(value: preferences)),
            ("com.atproto.repo.getRecord", 200, envelope(value: preferences, privateRecord: false)),
            ("com.atproto.repo.deleteRecord", 403, ["error": .string("CleanupPermissionRequired")]),
        ])
        let personal = client(fixture)
        #expect(try await personal.getMigratedRecord(collection: collection, rkey: "self").record?.value == preferences)
        #expect(personal.pendingCleanupCollections == [collection])
    }

    @Test("Remote cleanup authorization failures remain failures")
    func remoteCleanupFailure() async {
        let fixture = Fixture([
            ("com.atproto.space.getSpace", 200, opened),
            ("com.atproto.space.getRecord", 200, envelope(value: preferences)),
            ("com.atproto.repo.getRecord", 200, envelope(value: preferences, privateRecord: false)),
            ("com.atproto.repo.deleteRecord", 403, ["error": .string("InsufficientScope")]),
        ])
        await #expect(throws: PersonalSpaceRequestError.self) {
            try await client(fixture).getMigratedRecord(collection: collection, rkey: "self")
        }
    }

    @Test("Private deletion markers prevent an unremoved public copy from resurrecting configuration")
    func deletionDoesNotResurrect() async throws {
        let publicURI = "at://\(did)/\(collection)/self"
        let key = SHA256.hash(data: Data(("delete\n" + publicURI).utf8)).map { String(format: "%02x", $0) }.joined()
        let markerURI = "\(space)/\(did)/app.thesocialwire.migrationRecord/\(key)"
        let marker: JSONValue = .object(["$type": .string("app.thesocialwire.migrationRecord"),
            "source": .object(["uri": .string(publicURI), "cid": .string("cid")]), "value": preferences, "deleted": .bool(true)])
        let archiveKey = SHA256.hash(data: Data((publicURI + "\n" + "cid").utf8)).map { String(format: "%02x", $0) }.joined()
        let archiveURI = "\(space)/\(did)/app.thesocialwire.migrationRecord/\(archiveKey)"
        let archive: JSONValue = .object(["$type": .string("app.thesocialwire.migrationRecord"),
            "source": .object(["uri": .string(publicURI), "cid": .string("cid")]), "value": preferences])
        let markerResponse: [String: JSONValue] = ["uri": .string(markerURI), "cid": .string("markerCID"), "value": marker]
        let fixture = Fixture([
            ("com.atproto.space.getSpace", 200, opened),
            ("com.atproto.space.getRecord", 200, envelope(value: preferences)),
            ("com.atproto.space.putRecord", 200, ["uri": .string(markerURI), "cid": .string("markerCID")]),
            ("com.atproto.space.getRecord", 200, markerResponse),
            ("com.atproto.space.deleteRecord", 200, [:]),
            ("com.atproto.space.getRecord", 400, ["error": .string("RecordNotFound")]),
            ("com.atproto.repo.getRecord", 200, envelope(value: preferences, privateRecord: false)),
            ("com.atproto.space.getRecord", 200, markerResponse),
            ("com.atproto.space.createRecord", 200, ["uri": .string(archiveURI), "cid": .string("archiveCID")]),
            ("com.atproto.space.getRecord", 200, ["uri": .string(archiveURI), "cid": .string("archiveCID"), "value": archive]),
            ("com.atproto.repo.deleteRecord", 403, ["error": .string("CleanupPermissionRequired")]),
        ])
        let personal = client(fixture)
        try await personal.deleteRecord(collection: collection, rkey: "self")
        let restored = try await personal.getMigratedRecord(collection: collection, rkey: "self")
        #expect(restored.supported)
        #expect(restored.record == nil)
        #expect(personal.pendingCleanupCollections == [collection])
    }

}
