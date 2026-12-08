import Foundation
import Testing
@testable import SocialWire

@Suite("Skyreader RSS subscriptions") @MainActor
struct SkyreaderSubscriptionsTests {
    let did = "did:plc:viewer"
    let collection = SkyreaderSubscriptions.collection
    var space: String { "at:space/\(did)/\(SkyreaderSubscriptions.type)/self" }
    var record: SkyreaderFeedSubscriptionRecord {
        .init(type: collection, createdAt: "2026-12-01T12:00:00Z", feedUrl: "https://news.example/rss")
    }
    var opened: [String: JSONValue] { ["space": .string(space), "policy": .object(["$type": .string("com.atproto.personalspace.policy")])] }

    func fixture(_ permissions: @escaping (String) -> Bool = { _ in true },
                 _ responder: @escaping (String, [String: String], [String: JSONValue]) throws -> (Int, [String: JSONValue])) -> SkyreaderSubscriptions {
        let client = PersonalSpaceClient(did: did) { method, query, body in
            let (status, reply) = try responder(method, query, try body.map { try JSONDecoder().decode([String: JSONValue].self, from: $0) } ?? [:])
            return (try JSONEncoder().encode(reply), HTTPURLResponse(url: URL(string: "https://example.com")!, statusCode: status,
                httpVersion: nil, headerFields: nil)!)
        }
        return SkyreaderSubscriptions(client: client, grants: permissions)
    }

    @Test("Read-only, declined and foreign grants never authorize a write or creation")
    func grants() async {
        let read = "space:app.skyreader.space.subscriptions?skey=self&collection=app.skyreader.feed.subscription&action=read"
        #expect(SkyreaderSubscriptions.grants(read, action: "read", did: did))
        #expect(!SkyreaderSubscriptions.grants(read, action: "manage", did: did))
        #expect(!SkyreaderSubscriptions.grants(read + "&authority=did:plc:other", action: "read", did: did))
        #expect(!SkyreaderSubscriptions.grants("space:app.thesocialwire.personal", action: "create", did: did))
        let store = fixture({ _ in false }) { _, _, _ in Issue.record("Declined scope must not fall back to a public write"); return (500, [:]) }
        await #expect(throws: (any Error).self) { try await store.create(record, destination: .privateSpace) }
        #expect((try? await store.records())?.isEmpty == true)
    }

    @Test("Private reader grants never leak onto unrelated routes or prefixes")
    func readerRouteAllowlist() {
        for route in [SocialWireXRPCMethod.getSidebar, SocialWireXRPCMethod.getEntry, SocialWireXRPCMethod.getFeed, "/v1/appview/bootstrap-stream"] {
            #expect(SocialWireGatewayClient.needsSkyreaderDelegation(path: route))
            #expect(!SocialWireGatewayClient.needsSkyreaderDelegation(path: route + "/extra"))
        }
        #expect(!SocialWireGatewayClient.needsSkyreaderDelegation(path: SocialWireXRPCMethod.getPreferences))
    }

    @Test("Unusable policies and denied grants do not become an empty private list or a public write")
    func unavailablePrivateList() async throws {
        for response in [(403, ["error": JSONValue.string("InsufficientScope")]),
                         (200, ["space": JSONValue.string(space), "policy": .object(["$type": .string("other.policy")])])] {
            var calls: [String] = []
            let store = fixture { method, _, _ in calls.append(method); return response }
            await #expect(throws: (any Error).self) { try await store.records() }
            await #expect(throws: (any Error).self) { try await store.create(record, destination: .privateSpace) }
            #expect(calls == ["com.atproto.space.getSpace", "com.atproto.space.getSpace"])
        }
    }

    @Test("Ordinary reader requests can omit a revoked grant but direct private operations still fail")
    func optionalReaderPermission() {
        #expect(SocialWireGatewayClient.missingReaderDelegation(.init(status: 403, code: "InsufficientScope")))
        #expect(SocialWireGatewayClient.missingReaderDelegation(.init(status: 400, code: "RepoNotFound")))
        #expect(!SocialWireGatewayClient.missingReaderDelegation(.init(status: 503, code: "ServiceUnavailable")))
    }

    @Test("Historical membership reads obtain delegation without migrating records or creating a missing Space")
    func historicalReadOnly() async throws {
        var exists = false, calls: [String] = []
        let target = "at:space/\(did)/\(PersonalSpaceClient.spaceType)/self"
        let store = fixture { method, query, body in
            #expect(query["space"] == target && body.isEmpty)
            calls.append(method)
            if method.hasSuffix(".getSpace") {
                return exists ? (200, ["space": .string(target), "policy": .object(["$type": .string("com.atproto.personalspace.policy")])]) :
                    (404, ["error": .string("SpaceNotFound")])
            }
            #expect(method == "com.atproto.space.getDelegationToken")
            return (200, ["token": .string("historical")])
        }
        #expect(try await store.client.existingDelegationToken() == nil)
        exists = true
        #expect(try await store.client.existingDelegationToken() == "historical")
        #expect(calls == ["com.atproto.space.getSpace", "com.atproto.space.getSpace", "com.atproto.space.getDelegationToken"])
    }

    @Test("Opt-in public inventory reads only public records")
    func publicInventory() async throws {
        let store = fixture({ _ in false }) { method, query, _ in
            #expect(method == "com.atproto.repo.listRecords" && query["space"] == nil)
            return (200, ["records": .array([.object(["uri": .string("at://\(did)/\(collection)/old-key"), "cid": .string("1"),
                "value": .object(["$type": .string(collection), "feedUrl": .string("https://example.com/rss")])])])])
        }
        let rows = try await store.publicRecords()
        #expect(rows.first?.value.feedUrl == "https://example.com/rss")
    }

    @Test("A missing list is created only by an explicit private write, with the owner-only policy and a TID")
    func lazyCreation() async throws {
        var exists = false, calls: [String] = []
        let store = fixture { method, query, body in
            calls.append(method)
            switch method {
            case "com.atproto.space.getSpace":
                #expect(query["space"] == space)
                return exists ? (200, opened) : (400, ["error": .string("SpaceNotFound")])
            case "com.atproto.space.createSpace":
                #expect(body["spaceType"] == .string(SkyreaderSubscriptions.type) && body["skey"] == .string("self"))
                #expect(body["policy"] == .object(["$type": .string("com.atproto.personalspace.policy")]))
                exists = true
                return (409, ["error": .string("SpaceAlreadyExists")])
            case "com.atproto.space.createRecord":
                let key = try #require(body["rkey"]?.string)
                #expect(key.range(of: #"^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$"#, options: .regularExpression) != nil)
                #expect(body["space"] == .string(space) && body["repo"] == .string(did))
                return (200, ["uri": .string("\(space)/\(did)/\(collection)/\(key)"), "cid": .string("new")])
            default: Issue.record("Unexpected method: \(method)"); return (500, [:])
            }
        }
        #expect(try await store.records().isEmpty)
        #expect(calls == ["com.atproto.space.getSpace"])
        try await store.create(record, destination: .privateSpace)
        #expect(calls.suffix(3) == ["com.atproto.space.createSpace", "com.atproto.space.getSpace", "com.atproto.space.createRecord"])
    }

    @Test("Explicit public additions never touch the Space and unsafe feed links cannot be written")
    func explicitPublic() async throws {
        var calls: [String] = []
        let store = fixture({ _ in false }) { method, _, body in
            calls.append(method)
            #expect(method == "com.atproto.repo.createRecord" && body["space"] == nil)
            #expect(body["rkey"]?.string?.count == 13)
            return (200, ["uri": .string("at://\(did)/\(collection)/" + (body["rkey"]?.string ?? "")), "cid": .string("new")])
        }
        try await store.create(record, destination: .publicRepo)
        for link in ["https://reader:password@news.example/feed", "https://news.example/rss?token=private",
                     "https://news.example/private/password", "https://news.example/rss#token=private"] {
            var unsafe = record
            unsafe.feedUrl = link
            await #expect(throws: (any Error).self) { try await store.create(unsafe, destination: .publicRepo) }
        }
        #expect(calls == ["com.atproto.repo.createRecord"])
    }

    @Test("Private pagination hydrates legacy non-TID records without values")
    func inventory() async throws {
        var reads: [String] = []
        let store = fixture { method, query, _ in
            if method.hasSuffix(".getSpace") { return (200, opened) }
            #expect(query["space"] == space && query["repo"] == did && query["collection"] == collection)
            if method.hasSuffix(".listRecords") {
                if query["cursor"] == "next" { return (200, ["records": .array([])]) }
                return (200, ["records": .array([.object(["rkey": .string("legacy-key"), "collection": .string(collection), "cid": .string("1")])]), "cursor": .string("next")])
            }
            reads.append(query["rkey"] ?? "")
            return (200, ["uri": .string("\(space)/\(did)/\(collection)/legacy-key"), "cid": .string("1"),
                          "value": .object(["$type": .string(collection), "feedUrl": .string("https://news.example/rss")])])
        }
        let rows = try await store.records()
        let legacy = try JSONDecoder().decode(SkyreaderFeedSubscriptionRecord.self, from: JSONEncoder().encode(try #require(rows.first?.value)))
        #expect(legacy.feedUrl == "https://news.example/rss" && legacy.createdAt == nil)
        #expect(rows.map(\.uri) == ["\(space)/\(did)/\(collection)/legacy-key"] && reads == ["legacy-key"])
    }

    @Test("A stale explicit selection never falls back to deleting another membership")
    func staleSelection() throws {
        #expect(throws: (any Error).self) { try SkyreaderSubscriptions.selectedSource("private", from: ["public"]) }
        #expect(throws: (any Error).self) { try SkyreaderSubscriptions.selectedSource(nil, from: ["private", "public"]) }
        #expect(try SkyreaderSubscriptions.selectedSource("public", from: ["private", "public"]) == "public")
    }

    @Test("Category edits and deletes keep the selected source and preserve unknown feed fields")
    func changeSource() async throws {
        let key = "legacy-key", uri = "\(space)/\(did)/\(collection)/legacy-key"
        var changes: [String] = []
        let store = fixture { method, _, body in
            if method.hasSuffix(".getSpace") { return (200, opened) }
            if method.hasSuffix(".getRecord") {
                return (200, ["uri": .string(uri), "cid": .string("1"), "value": .object([
                    "$type": .string(collection), "future": .string("keep"), "feedUrl": .string("https://example.com/rss"),
                    "subjectDid": .string("did:plc:author")])])
            }
            #expect(body["space"] == .string(space) && body["rkey"] == .string(key))
            if method.hasSuffix(".putRecord") {
                #expect(body["record"]?.object?["future"] == .string("keep"))
                #expect(body["record"]?.object?["subjectDid"] == .string("did:plc:author"))
                #expect(body["record"]?.object?["category"] == .string("News"))
            }
            changes.append(method)
            return (200, [:])
        }
        try await store.change(uri: uri, .category("News"))
        try await store.change(uri: uri, .delete)
        await #expect(throws: (any Error).self) { try await store.change(uri: uri + "/other", .delete) }
        #expect(changes == ["com.atproto.space.putRecord", "com.atproto.space.deleteRecord"])
    }
}
