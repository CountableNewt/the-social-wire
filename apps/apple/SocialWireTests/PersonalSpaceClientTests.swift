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

    @Test("Feed checkpoints isolate aggregate feeds, filters and accounts")
    func feedCheckpointScopes() throws {
        let viewer = "did:example:" + UUID().uuidString
        let scopes = try [.subscribed, .following].flatMap { (source: ReaderListSource) in
            try ReaderFilter.allCases.map { try #require(FeedPositionScope(viewer: viewer, selection: .topLevel(source), filter: $0)) }
        }
        #expect(Set(scopes.map(\.key)) == ["subscribedAll", "subscribedUnread", "followingAll", "followingUnread"])
        #expect(FeedPositionScope(viewer: viewer, selection: .publication("pub"), filter: .all) == nil)
        let scope = scopes[0]
        defer { UserDefaults.standard.removeObject(forKey: scope.storageKey) }
        let time = "2026-12-09T12:00:00Z"
        let saved = FeedPosition(entryId: "story", publishedAt: time, updatedAt: time)
        scope.store(saved)
        scope.store(FeedPosition(entryId: "old", publishedAt: time, updatedAt: "2026-12-09T11:59:59.999Z"))
        #expect(scope.load() == saved)
        #expect(scopes[1].load() == nil)
        #expect(FeedPositionScope(viewer: "other", selection: .topLevel(.subscribed), filter: .all)?.load() == nil)
    }

    @Test("Missing articles use the closest earlier publication time even when presentation order differs")
    func feedCheckpointNearbyEntry() {
        let time = "2026-12-09T12:00:00Z"
        let anchor = FeedPosition(entryId: "missing", publishedAt: time, updatedAt: time)
        func entry(_ id: String, _ published: String) -> EntryListItem {
            EntryListItem(entryId: id, title: id, summary: nil, publishedAt: published,
                          thumbnailUrl: nil, thumbnailFallbackUrl: nil)
        }
        let entries = [entry("new", "2026-12-09T13:00:00Z"), entry("old", "2026-12-08T22:00:00Z"),
                       entry("near", "2026-12-09T11:00:00Z")]
        #expect(anchor.nearbyEntry(in: entries)?.entryId == "near")
        #expect(anchor.nearbyEntry(in: Array(entries.prefix(1))) == nil)
    }

    @Test("Verifier colors survive web round trips and unknown providers stay inactive")
    func portableVerifierPreferences() throws {
        let settings = AppSettings()
        let issuer = "did:web:example.org"
        let verification: JSONValue = .object([
            "trustedVerifierDIDs": .array([.string(issuer), .string("bad"), .string(issuer)]),
            "verifiesJerry": .bool(false),
            "includesBlueskyVerification": .bool(false),
            "verifierColors": .object(["bluesky": .string("#AbC123"), issuer: .string("oklch(0.6 0.23 5)"), "unknown": .string("#123456")])
        ])
        settings.applyPortableValues([
            "verification": verification,
            "socialSettings": .object(["requiresAltText": .bool(true), "contentProviderProxy": .string("did:web:unknown.example#bsky_appview")])
        ])
        #expect(settings.requiresAltText)
        #expect(settings.usesBlueskyContentProvider)
        #expect(settings.trustedVerifierDIDs == [issuer])
        #expect(!settings.verifiesJerry && !settings.includesBlueskyVerification)
        #expect(settings.portableValues["verification"]?.object?["verifierColors"] == .object([
            "bluesky": .string("#AbC123"), issuer: .string("oklch(0.6 0.23 5)")
        ]))
        settings.applyPortableValues(["verification": .object([:])])
        #expect(settings.verifiesJerry && settings.includesBlueskyVerification && settings.verifierColors.isEmpty)
    }

    @Test("Migration respects remote clears, local offline changes and unrelated fields")
    func portableMigration() throws {
        let local: [String: JSONValue] = [
            "sidebarExpandedKeys": .array([.string("folder:test")]),
            "verification": .object(["trustedVerifierDIDs": .array([.string("did:web:test.example")])]),
            "socialSettings": .object(["requiresAltText": .bool(true)])
        ]
        let remote: [String: JSONValue] = [
            "sidebarExpandedKeys": .array([]), "verification": .object([:]),
            "socialSettings": .object(["future": .bool(true)]), "future": .bool(false)
        ]
        let merged = SocialWireAppModel.mergePortableValues(local, baseline: local, current: remote)
        #expect(merged["verification"] == remote["verification"])
        #expect(merged["sidebarExpandedKeys"] == .array([]))
        #expect(merged["socialSettings"] == .object(["future": .bool(true), "requiresAltText": .bool(true)]))
        #expect(merged["future"] == .bool(false))
        #expect(SocialWireAppModel.mergePortableValues(local, baseline: local, current: [:]) == local)
        #expect(SocialWireAppModel.mergePortableValues(remote, baseline: local, current: local)["sidebarExpandedKeys"] == .array([]))
        let body = try XRPCClient.publicRecordBody(collection: collection, record: merged)
        let fields = try JSONDecoder().decode([String: JSONValue].self, from: JSONEncoder().encode(body))
        #expect(fields == ["future": .bool(false)])
    }

    @Test("Fresh installs leave verification absent for web legacy migration")
    func freshVerification() {
        let local = AppSettings().portableValues
        #expect(SocialWireAppModel.mergePortableValues(local, baseline: local, current: [:])["verification"] == nil)
    }

    @Test("Saved feed opt-outs survive upgrades, sync both ways and stay private")
    func savedFeedPostsSync() throws {
        let settings = AppSettings()
        #expect(settings.savedFeedPosts)
        let on = settings.portableValues
        settings.applyPortableValues(["savedFeedPosts": .bool(false)])
        #expect(!settings.savedFeedPosts)
        let off = settings.portableValues
        func merged(_ local: [String: JSONValue], _ baseline: [String: JSONValue], _ remote: Bool) -> JSONValue? {
            SocialWireAppModel.mergePortableValues(local, baseline: baseline, current: ["savedFeedPosts": .bool(remote)])["savedFeedPosts"]
        }
        #expect(merged(on, [:], false) == .bool(false))
        #expect(merged(off, [:], true) == .bool(false))
        #expect(merged(on, off, false) == .bool(true))
        #expect(merged(off, off, true) == .bool(true))
        let body = try XRPCClient.publicRecordBody(collection: collection, record: JSONValue.object(["savedFeedPosts": .bool(false)]))
        #expect(try JSONDecoder().decode([String: JSONValue].self, from: JSONEncoder().encode(body)).isEmpty)
    }

    @Test("Concurrent verifier, badge and sidebar changes replay only local differences")
    func concurrentVerification() {
        let old = "did:web:old.example", added = "did:web:new.example", other = "did:web:other.example"
        let baseline: [String: JSONValue] = [
            "verification": .object([
                "includesBlueskyVerification": .bool(true), "verifiesJerry": .bool(false),
                "trustedVerifierDIDs": .array([.string(old)]),
                "verifierColors": .object(["bluesky": .string("#123456"), old: .string("#345678")])
            ]),
            "sidebarExpandedKeys": .array([.string("folder:old"), .string("folder:removed-remotely")])
        ]
        let local: [String: JSONValue] = [
            "verification": .object([
                "includesBlueskyVerification": .bool(true),
                "trustedVerifierDIDs": .array([.string(added)]),
                "verifierColors": .object([added: .string("#aaaaaa")])
            ]),
            "sidebarExpandedKeys": .array([.string("folder:removed-remotely"), .string("folder:new")])
        ]
        let remote: [String: JSONValue] = [
            "verification": .object([
                "includesBlueskyVerification": .bool(false), "verifiesJerry": .bool(false),
                "trustedVerifierDIDs": .array([.string(old), .string(other)]),
                "verifierColors": .object(["bluesky": .string("#123456"), other: .string("#bbbbbb")])
            ]),
            "sidebarExpandedKeys": .array([.string("folder:old"), .string("folder:other")])
        ]
        let result = SocialWireAppModel.mergePortableValues(local, baseline: baseline, current: remote)
        #expect(result["sidebarExpandedKeys"] == .array([.string("folder:other"), .string("folder:new")]))
        #expect(result["verification"] == .object([
            "includesBlueskyVerification": .bool(false),
            "trustedVerifierDIDs": .array([.string(other), .string(added)]),
            "verifierColors": .object([other: .string("#bbbbbb"), added: .string("#aaaaaa")])
        ]))
    }

    @Test("Private feed writes merge sibling positions and unknown preferences")
    func feedCheckpointMerge() async throws {
        let scope = try #require(FeedPositionScope(viewer: did, selection: .topLevel(.following), filter: .unread))
        let stamp = "2026-12-09T12:00:00Z"
        let anchor = FeedPosition(entryId: "story", publishedAt: stamp, updatedAt: stamp)
        let prior = JSONValue.object(["$type": .string(collection), "future": .string("keep"),
                                      "feedPositions": .object(["subscribedAll": anchor.value])])
        let fixture = Fixture([("com.atproto.space.getSpace", 200, opened),
                               ("com.atproto.space.getRecord", 200, envelope(value: prior)),
                               ("com.atproto.space.putRecord", 200, envelope(value: prior))])
        let personal = client(fixture)
        personal.acceptLoginMigration()
        try await personal.saveFeedPosition(anchor, for: scope)
        let body = fixture.bodies.last?["record"]?.object
        #expect(body?["future"] == .string("keep"))
        #expect(body?["feedPositions"] == .object(["subscribedAll": anchor.value, "followingUnread": anchor.value]))

        let publicBody = try XRPCClient.publicRecordBody(collection: collection, record: prior)
        let publicFields = try JSONDecoder().decode([String: JSONValue].self, from: JSONEncoder().encode(publicBody))
        #expect(publicFields["feedPositions"] == nil)
        #expect(publicFields["future"] == .string("keep"))
        let fallback = Fixture([("com.atproto.space.getSpace", 501, ["error": .string("MethodNotImplemented")])])
        try await client(fallback).saveFeedPosition(anchor, for: scope)
        #expect(fallback.methods == ["com.atproto.space.getSpace"])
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

    @Test("Completed actor bypasses all inventories and migration services")
    func loginMarkerFastPath() async {
        let actor = PersonalSpaceClient.actorCollection
        let fixture = Fixture([("com.atproto.repo.getRecord", 200, [
            "uri": .string("at://\(did)/\(actor)/self"), "cid": .string("actor-v1"),
            "value": .object(["$type": .string(actor), "spacesMigrationCompleted": .bool(true)])
        ])])
        let migration = PersonalSpaceLoginMigration(), personal = client(fixture)
        func unexpected() -> Bool { Issue.record("Unexpected migration service request"); return false }
        let ready = await migration.run(client: personal, prepareDrafts: unexpected, importDrafts: { _ = unexpected() },
            historyIsPrivate: unexpected, recoverHistory: { _ = unexpected() }, migrateSchedules: { _ = unexpected(); return .incomplete })
        #expect(ready && personal.loginMigrationComplete)
        #expect(fixture.methods == ["com.atproto.repo.getRecord"])
    }

    @Test("A failed eligibility check offers account retry and a completed actor opens without migration")
    func retryEligibilityCheck() async {
        let actor = PersonalSpaceClient.actorCollection, migration = PersonalSpaceLoginMigration()
        let fixture = Fixture([
            ("com.atproto.repo.getRecord", 503, ["error": .string("ServiceUnavailable")]),
            ("com.atproto.repo.getRecord", 200, [
                "uri": .string("at://\(did)/\(actor)/self"), "cid": .string("complete"),
                "value": .object(["$type": .string(actor), "spacesMigrationCompleted": .bool(true)])
            ])
        ])
        let personal = PersonalSpaceClient(did: did) { method, query, body in
            #expect(migration.status == .checking)
            return try fixture.request(method, query: query, body: body)
        }
        func run() async -> Bool {
            await migration.run(client: personal, prepareDrafts: {
                Issue.record("Completed accounts should skip the draft inventory"); return false
            }, importDrafts: {}, historyIsPrivate: { false }, recoverHistory: {}, migrateSchedules: { .incomplete })
        }
        #expect(await !run())
        guard case .unavailable(let message) = migration.status else { Issue.record("Expected a workspace error during eligibility check"); return }
        #expect(message.contains("ServiceUnavailable") && message.contains("503"))
        #expect(!message.contains("Spaces"))
        #expect(await run())
        #expect(migration.status == .ready)
    }

    @Test("Eligibility failures retain authentication and connectivity guidance")
    func eligibilityDiagnostics() {
        let migration = PersonalSpaceLoginMigration()
        migration.fail(PersonalSpaceRequestError(status: 403, code: "InsufficientScope"))
        guard case .unavailable(let permission) = migration.status else { Issue.record("Expected account access error"); return }
        #expect(permission.contains("sign in again") && permission.contains("InsufficientScope") && permission.contains("403"))
        let offline = URLError(.notConnectedToInternet)
        migration.fail(offline)
        #expect(migration.status == .unavailable(offline.localizedDescription))
    }

    @Test("An unsupported PDS creates a pending actor and opens the signed-in app")
    func unsupportedLogin() async {
        let actor = PersonalSpaceClient.actorCollection
        let fixture = Fixture([
            ("com.atproto.repo.getRecord", 400, ["error": .string("RecordNotFound")]),
            ("com.atproto.repo.createRecord", 200, ["uri": .string("at://\(did)/\(actor)/self"), "cid": .string("actor-v1")]),
            ("com.atproto.space.getSpace", 404, ["error": .string("InvalidRequest"), "message": .string("Unknown handler")]),
        ])
        let migration = PersonalSpaceLoginMigration(), personal = client(fixture)
        let ready = await migration.run(client: personal, prepareDrafts: { Issue.record("Unexpected draft check"); return false },
            importDrafts: {}, historyIsPrivate: { false }, recoverHistory: {}, migrateSchedules: { .incomplete })
        #expect(ready && !personal.loginMigrationComplete)
        #expect(fixture.bodies.first?["record"]?.object?["spacesMigrationCompleted"] == .bool(false))
    }

    @Test("Final verification preserves actor fields and checks the inventoried repository revision")
    func completionCAS() async throws {
        let actor = PersonalSpaceClient.actorCollection
        let uri = "at://\(did)/\(actor)/self"
        let fixture = Fixture([("com.atproto.repo.putRecord", 200, ["uri": .string(uri), "cid": .string("new")])])
        let old = RepoRecord(uri: uri, cid: "old", value: JSONValue.object(["$type": .string(actor), "label": .string("kept")]))
        try await client(fixture).setActorCompletion(true, previous: old, commit: "head")
        #expect(fixture.bodies.first?["swapRecord"] == .string("old"))
        #expect(fixture.bodies.first?["swapCommit"] == .string("head"))
        #expect(fixture.bodies.first?["record"]?.object?["label"] == .string("kept"))
    }

    @Test("A changed repository head must be inventoried again")
    func failingCompletionCAS() async throws {
        let actor = PersonalSpaceClient.actorCollection
        let uri = "at://\(did)/\(actor)/self"
        let fields: JSONValue = .object(["$type": .string(actor), "spacesMigrationCompleted": .bool(false)])
        let fixture = Fixture([
            ("com.atproto.repo.putRecord", 400, ["error": .string("InvalidSwap")]),
            ("com.atproto.repo.getRecord", 200, ["uri": .string(uri), "cid": .string("old"), "value": fields])
        ])
        await #expect(throws: SocialWireError.self) {
            try await client(fixture).setActorCompletion(true, previous: RepoRecord(uri: uri, cid: "old", value: fields), commit: "head")
        }
        #expect(fixture.bodies.count == 1)
    }


    @Test("Interrupted public cleanup resumes without recopying or prematurely marking the account")
    func resumeLoginMigration() async throws {
        let actor = PersonalSpaceClient.actorCollection, actorURI = "at://\(did)/\(actor)/self"
        let prefs = collection, value = preferences
        var publicValue: JSONValue? = value, privateValue: JSONValue?, actorValue: JSONValue?
        var deleteAttempts = 0, privateCopies = 0, scheduleChecks = 0
        var inventoried = Set<String>()
        let personal = PersonalSpaceClient(did: did) { method, query, body in
            let fields = try body.map { try JSONDecoder().decode([String: JSONValue].self, from: $0) }
            let name = query["collection"] ?? fields?["collection"]?.string
            var status = 200, response: [String: JSONValue] = [:]
            switch method {
            case "com.atproto.repo.getRecord" where name == actor:
                if let actorValue { response = ["uri": .string(actorURI), "cid": .string("actorCID"), "value": actorValue] }
                else { status = 400; response = ["error": .string("RecordNotFound")] }
            case "com.atproto.repo.createRecord", "com.atproto.repo.putRecord":
                #expect(name == actor)
                actorValue = fields?["record"]
                response = ["uri": .string(actorURI), "cid": .string("actorCID")]
            case "com.atproto.sync.getLatestCommit": response = ["cid": .string("head")]
            case "com.atproto.space.getSpace": response = opened
            case "com.atproto.repo.listRecords":
                if let name { inventoried.insert(name) }
                response = ["records": .array(name == prefs && publicValue != nil ? [.object(envelope(value: value, privateRecord: false))] : [])]
            case "com.atproto.space.getRecord":
                if name == prefs, let privateValue { response = envelope(value: privateValue) }
                else { status = 400; response = ["error": .string("RecordNotFound")] }
            case "com.atproto.space.createRecord":
                #expect(name == prefs); privateCopies += 1; privateValue = fields?["record"]
            case "com.atproto.repo.deleteRecord":
                #expect(name == prefs && fields?["swapRecord"] == .string("cid"))
                deleteAttempts += 1
                if deleteAttempts == 1 { status = 503; response = ["error": .string("ServiceUnavailable")] }
                else { publicValue = nil }
            default: Issue.record("Unexpected request: \(method)")
            }
            return (try JSONEncoder().encode(response), HTTPURLResponse(url: URL(string: "https://pds.example")!, statusCode: status, httpVersion: nil, headerFields: nil)!)
        }
        let migration = PersonalSpaceLoginMigration()
        func run() async -> Bool {
            await migration.run(client: personal, prepareDrafts: { false }, importDrafts: {}, historyIsPrivate: { false },
                recoverHistory: {}, migrateSchedules: { scheduleChecks += 1; return .verified(posts: 0, articles: 0) })
        }
        #expect(await !run())
        guard case .migration(.failed) = migration.status else { Issue.record("Expected migration retry after cleanup started"); return }
        #expect(publicValue == value && privateValue == value && actorValue?.object?["spacesMigrationCompleted"] == .bool(false))
        #expect(await run())
        #expect(publicValue == nil && privateCopies == 1 && scheduleChecks == 1)
        #expect(actorValue?.object?["spacesMigrationCompleted"] == .bool(true))
        #expect(inventoried == Set(PersonalSpaceClient.migrationCollections))
        #expect(inventoried.isDisjoint(with: XRPCClient.historicalPrivateCollections))
    }

    @Test("Markerless private-only accounts store the actor marker without a full migration")
    func inferPrivateAccount() async {
        let actor = PersonalSpaceClient.actorCollection, uri = "at://\(did)/\(actor)/self"
        let actorRow: [String: JSONValue] = ["uri": .string(uri), "cid": .string("cid"),
            "value": .object(["$type": .string(actor), "spacesMigrationCompleted": .bool(false)])]
        var privateRow = envelope(value: preferences)
        privateRow["collection"] = .string(collection)
        privateRow["rkey"] = .string("self")
        let emptyPublic = PersonalSpaceClient.migrationCollections.map { _ in ("com.atproto.repo.listRecords", 200, ["records": JSONValue.array([])]) }
        let fixture = Fixture([
            ("com.atproto.repo.getRecord", 200, actorRow), ("com.atproto.space.getSpace", 200, opened),
            ("com.atproto.sync.getLatestCommit", 200, ["cid": .string("head")]),
        ] + emptyPublic + [
            ("com.atproto.space.listRecords", 200, ["records": .array([.object(privateRow)])]),
            ("com.atproto.repo.getRecord", 200, actorRow),
            ("com.atproto.repo.putRecord", 200, ["uri": .string(uri), "cid": .string("new")]),
        ])
        let migration = PersonalSpaceLoginMigration()
        let ready = await migration.run(client: client(fixture), prepareDrafts: {
            #expect(migration.status == .checking)
            return false
        }, importDrafts: { Issue.record("Unexpected draft import") }, historyIsPrivate: {
            #expect(migration.status == .checking)
            return true
        },
            recoverHistory: { Issue.record("Unexpected history migration") },
            migrateSchedules: { Issue.record("Unexpected scheduler request"); return .incomplete })
        #expect(ready)
        #expect(fixture.bodies.last?["swapCommit"] == .string("head"))
    }

    @Test("Native draft import writes a web-compatible document and verifies every attachment chunk")
    func articleDocumentAndAttachment() async throws {
        let id = "b37ff413-15bb-402a-873c-7183b0862628", assetID = "21fdada0-8205-43ba-ab9f-3fd96cd2ee24"
        let mutation = "5a4d7fb4-e1ae-4c6d-9155-417fe78aeb1c", date = "2026-12-01T12:00:00Z"
        let bytes = Data(repeating: 42, count: 32_769)
        let hash = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
        let asset: JSONValue = .object(["assetId": .string(assetID), "kind": .string("photo"), "state": .string("ready"),
            "name": .string("photo.jpg"), "contentType": .string("image/jpeg"), "sha256": .string(hash), "byteLength": .number(Double(bytes.count))])
        let draft: JSONValue = .object(["id": .string(id), "markdown": .string("Line 1\n👩🏻‍💻 / café"),
            "assets": .array([.object(["id": .string(assetID), "mimeType": .string("image/jpeg")])])])
        let document: JSONValue = .object(["draft": draft, "revision": .number(1), "deleted": .bool(false),
            "updatedAt": .string(date), "draftId": .string(id), "mutationId": .string(mutation),
            "attachments": .array([.object(["localAssetId": .string(assetID), "asset": asset])])])
        var stored: [String: JSONValue] = [:], downloads = 0, sourceAvailable = true
        let client = PersonalSpaceClient(did: did) { method, query, body in
            var status = 200, result: [String: JSONValue] = [:]
            if method == "com.atproto.space.getSpace" { result = opened }
            else {
                let fields = try body.map { try JSONDecoder().decode([String: JSONValue].self, from: $0) }
                let name = try #require(query["collection"] ?? fields?["collection"]?.string)
                let key = try #require(query["rkey"] ?? fields?["rkey"]?.string)
                let uri = "\(space)/\(did)/\(name)/\(key)"
                if method == "com.atproto.space.createRecord" {
                    #expect(stored[uri] == nil)
                    stored[uri] = fields?["record"]
                    result = ["uri": .string(uri), "cid": .string("cid")]
                } else if let existing = stored[uri] {
                    result = ["uri": .string(uri), "cid": .string("cid"), "value": existing]
                } else { status = 400; result = ["error": .string("RecordNotFound")] }
            }
            return (try JSONEncoder().encode(result), HTTPURLResponse(url: URL(string: "https://pds.example")!, statusCode: status, httpVersion: nil, headerFields: nil)!)
        }
        let importer = ArticleDraftSpaceMigration(client: client) { method, query, _ in
            if method.hasSuffix(".beginSpaceMigration") { return Data(#"{"legacyWritesFrozen":true}"#.utf8) }
            if method.hasSuffix(".list") { return try JSONEncoder().encode(["drafts": JSONValue.array([document])]) }
            #expect(method.hasSuffix(".getAttachment") && query["assetId"] == assetID)
            downloads += 1
            guard sourceAvailable else { throw URLError(.resourceUnavailable) }
            return bytes
        }
        #expect(try await importer.hasFrozenDrafts())
        try await importer.importFrozenDrafts()
        try await importer.importFrozenDrafts()
        #expect(downloads == 1)
        #expect(stored.count == 4)
        let head = try #require(stored["\(space)/\(did)/app.thesocialwire.articleDraftHead/\(id)"]?.object)
        let sha = try #require(head["sha256"]?.string)
        let chunk = try #require(stored["\(space)/\(did)/app.thesocialwire.articleDraftChunk/\(id):\(sha):0"]?.object)
        let encodedDocument = try #require(chunk["data"]?.string)
        let content = try #require(Data(base64Encoded: encodedDocument))
        #expect(try JSONDecoder().decode(JSONValue.self, from: content) == document)
        #expect(SHA256.hash(data: content).map { String(format: "%02x", $0) }.joined() == sha)
        // Interrupt the copy after the attachment chunks, before the document and head were published.
        let headKey = "\(space)/\(did)/app.thesocialwire.articleDraftHead/\(id)"
        let attachmentLastKey = "\(space)/\(did)/app.thesocialwire.articleDraftChunk/\(id):\(hash):1"
        let goodLastChunk = try #require(stored[attachmentLastKey]?.object)
        stored.removeValue(forKey: headKey)
        stored.removeValue(forKey: "\(space)/\(did)/app.thesocialwire.articleDraftChunk/\(id):\(sha):0")
        sourceAvailable = false
        var corrupt = goodLastChunk
        corrupt["data"] = .string(Data([0]).base64EncodedString())
        stored[attachmentLastKey] = .object(corrupt)
        await #expect(throws: SocialWireError.self) { try await importer.importFrozenDrafts() }
        #expect(stored[headKey] == nil && downloads == 1)

        stored.removeValue(forKey: attachmentLastKey)
        await #expect(throws: URLError.self) { try await importer.importFrozenDrafts() }
        #expect(stored[headKey] == nil && downloads == 2)

        stored[attachmentLastKey] = .object(goodLastChunk)
        try await importer.importFrozenDrafts()
        #expect(stored[headKey] == .object(head) && downloads == 2)

        stored = stored.filter { !$0.key.contains("/app.thesocialwire.articleDraftChunk/") }
        let revisions = "app.thesocialwire.articleDraftRevision"
        stored["\(space)/\(did)/\(revisions)/\(id):2"] = .object(["$type": .string(revisions), "version": .number(1),
            "draftId": .string(id), "revision": .number(2), "deleted": .bool(true), "mutationId": .string(mutation)])
        try await importer.importFrozenDrafts()
        #expect(stored.count == 2 && downloads == 2)

    }

    @Test("A migrated account cannot fall back to public storage if its PDS loses Spaces")
    func migratedAccountRetainsPrivacy() async {
        let fixture = Fixture([("com.atproto.space.getSpace", 501, ["error": .string("MethodNotImplemented")])])
        let personal = client(fixture)
        personal.acceptLoginMigration()
        await #expect(throws: SocialWireError.self) {
            try await personal.getMigratedRecord(collection: collection, rkey: "self")
        }
        #expect(fixture.methods == ["com.atproto.space.getSpace"])
    }

}
