import Foundation
import Testing
@testable import SocialWire

@Suite("Delegated Accounts")
struct DelegatedAccountsTests {
    @Test("Atomic post edits preflight both creation and deletion")
    func atomicEditPermissions() throws {
        let body = Data(#"{"writes":[{"$type":"com.atproto.repo.applyWrites#delete","collection":"app.bsky.feed.post"},{"$type":"com.atproto.repo.applyWrites#create","collection":"app.bsky.feed.post"}]}"#.utf8)
        let required = try OAuthScopePermissions.applyWritesScopes(body)
        #expect(required == ["repo:app.bsky.feed.post?action=create", "repo:app.bsky.feed.post?action=delete"])
        #expect(!OAuthScopePermissions.grants("repo:app.bsky.feed.post?action=create", contain: required))
        #expect(OAuthScopePermissions.grants("repo:app.bsky.feed.post?action=create&action=delete", contain: required))
        #expect(throws: (any Error).self) {
            try OAuthScopePermissions.applyWritesScopes(Data(#"{"writes":[{"collection":"app.bsky.feed.post"}]}"#.utf8))
        }
    }

    @Test("Post management requires deletion consent without granting in-place updates")
    func postManagementPermissions() {
        let create = "repo:app.bsky.feed.post?action=create"
        let manage = create + "&action=delete"
        #expect(!OAuthScopePermissions.grants(create, contain: [manage]))
        #expect(OAuthScopePermissions.grants(manage, contain: [create, "repo:app.bsky.feed.post?action=delete"]))
        #expect(!OAuthScopePermissions.grants(manage, contain: ["repo:app.bsky.feed.post?action=update"]))
        #expect(OAuthScopePermissions.grants(create + " repo:app.bsky.feed.post?action=delete", contain: [manage]))
    }

    final class MemoryStore: OAuthSessionStoring, @unchecked Sendable {
        var values: [String: String] = [:]
        func string(for key: String) -> String? { values[key] }
        func set(_ value: String, for key: String) { values[key] = value }
        func remove(_ key: String) { values[key] = nil }
    }

    @Test("Each delegated session uses its own Keychain namespace")
    func namespacedStorage() {
        let base = MemoryStore()
        base.set("personal", for: "oauth.session.v2")
        let first = NamespacedOAuthSessionStore(base: base, namespace: "a")
        let second = NamespacedOAuthSessionStore(base: base, namespace: "b")
        first.set("brand-a", for: "oauth.session.v2")
        second.set("brand-b", for: "oauth.session.v2")
        #expect(base.string(for: "oauth.session.v2") == "personal")
        #expect(first.string(for: "oauth.session.v2") == "brand-a")
        #expect(second.string(for: "oauth.session.v2") == "brand-b")
        first.remove("oauth.session.v2")
        #expect(first.string(for: "oauth.session.v2") == nil)
        #expect(second.string(for: "oauth.session.v2") == "brand-b")
    }

    @Test("A delegated account belongs to one personal owner and never to itself")
    func registryOwnership() throws {
        let defaults = try #require(UserDefaults(suiteName: "DelegatedAccountsTests-\(UUID())"))
        let registry = DelegatedAccountRegistry(defaults: defaults)
        try registry.add(DelegatedAccountRecord(did: "did:plc:brand", slot: "s1"), ownerDID: "did:plc:owner")
        #expect(registry.accounts(ownerDID: "did:plc:owner").map(\.did) == ["did:plc:brand"])
        #expect(throws: DelegatedAccountError.linkedElsewhere) {
            try registry.add(DelegatedAccountRecord(did: "did:plc:brand", slot: "s2"), ownerDID: "did:plc:other")
        }
        #expect(throws: DelegatedAccountError.personalAccount) {
            try registry.add(DelegatedAccountRecord(did: "did:plc:owner", slot: "s3"), ownerDID: "did:plc:owner")
        }
        registry.remove(did: "did:plc:brand", ownerDID: "did:plc:owner")
        #expect(registry.accounts(ownerDID: "did:plc:owner").isEmpty)
    }

    @Test("Reauthorization replaces only the selected delegated link after successful consent")
    func reauthorizationReplacement() throws {
        let defaults = try #require(UserDefaults(suiteName: "DelegatedAccountsTests-\(UUID())"))
        let registry = DelegatedAccountRegistry(defaults: defaults)
        let owner = "did:plc:owner"
        let prior = DelegatedAccountRecord(did: "did:plc:brand", slot: "prior")
        let next = DelegatedAccountRecord(did: prior.did, slot: "next")
        let other = DelegatedAccountRecord(did: "did:plc:other", slot: "different")
        try registry.add(prior, ownerDID: owner)
        #expect(throws: DelegatedAccountError.linkChanged) { try registry.add(other, ownerDID: owner, replacing: prior) }
        #expect(registry.accounts(ownerDID: owner) == [prior])
        try registry.add(next, ownerDID: owner, replacing: prior)
        #expect(throws: DelegatedAccountError.linkChanged) { try registry.add(prior, ownerDID: owner, replacing: prior) }
        #expect(registry.accounts(ownerDID: owner) == [next])
        registry.remove(did: next.did, ownerDID: owner)
        #expect(throws: DelegatedAccountError.linkChanged) { try registry.add(next, ownerDID: owner, replacing: next) }
    }

    private actor DelegatedProfileRecorder {
        var writes: [[String: JSONValue]] = []
        func send(_ request: URLRequest) throws -> (Data, URLResponse) {
            let url = try #require(request.url)
            #expect(request.value(forHTTPHeaderField: "DPoP") != nil)
            var body = #"{"uri":"at://did:plc:brand/app.bsky.actor.profile/self","cid":"brand-cid","value":{"$type":"app.bsky.actor.profile","displayName":"Brand Before","description":"Old bio","pinnedPost":{"uri":"at://pinned","cid":"pinned-cid"},"avatar":{"ref":{"$link":"old-avatar-cid"}}}}"#
            if request.httpMethod == "POST" {
                writes.append(try JSONDecoder().decode([String: JSONValue].self, from: #require(request.httpBody)))
                body = #"{"uri":"at://did:plc:brand/app.bsky.actor.profile/self","cid":"brand-cid-2"}"#
            }
            return (Data(body.utf8), try #require(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)))
        }
    }

    @MainActor
    private func signedInDelegatedAccount(
        record: DelegatedAccountRecord,
        baseStore: MemoryStore,
        transport: @escaping @Sendable (URLRequest) async throws -> (Data, URLResponse)
    ) async throws -> DelegatedAccount {
        let namespaced = NamespacedOAuthSessionStore(base: baseStore, namespace: record.slot)
        let session = AuthSession(
            did: record.did,
            pdsURL: URL(string: "https://pds.brand.test")!,
            tokenEndpoint: URL(string: "https://issuer.brand.test/token")!,
            accessToken: "brand-access",
            refreshToken: "brand-refresh",
            tokenType: "DPoP",
            scope: ATProtoOAuthService.scopes,
            expiresAt: .distantFuture
        )
        let persisted: [String: Any] = [
            "session": try JSONSerialization.jsonObject(with: JSONEncoder().encode(session)),
            "dpopPrivateKey": Data(repeating: 2, count: 32).base64EncodedString(),
            "clientID": ATProtoOAuthConfig.clientID,
        ]
        namespaced.set(try JSONSerialization.data(withJSONObject: persisted).base64EncodedString(), for: "oauth.session.v2")
        let account = DelegatedAccount(record: record, keychain: baseStore, xrpcTransport: transport)
        await account.restoreSession()
        return account
    }

    @Test("Delegated profile editing reads and writes through the delegated session and applies the saved profile")
    @MainActor
    func delegatedProfileEditAndApply() async throws {
        let defaults = try #require(UserDefaults(suiteName: "DelegatedAccountsTests-\(UUID())"))
        let registry = DelegatedAccountRegistry(defaults: defaults)
        let owner = "did:plc:owner"
        let record = DelegatedAccountRecord(did: "did:plc:brand", slot: "slot-1")
        try registry.add(record, ownerDID: owner)

        let baseStore = MemoryStore()
        let recorder = DelegatedProfileRecorder()
        let account = try await signedInDelegatedAccount(record: record, baseStore: baseStore) { try await recorder.send($0) }
        account.profile = DelegatedAccountProfile(did: record.did, handle: "brand.test", displayName: "Brand Before", avatar: nil)
        let model = DelegatedAccountsModel(ownerDID: owner, registry: registry, keychain: baseStore, currentOwnerDID: { owner })

        let target = ProfileEditorModel.Target.delegated(account: account, model: model)
        let editor = ProfileEditorModel()
        await editor.load(target: target)
        #expect(editor.isLoaded)
        #expect(editor.displayName == "Brand Before")
        #expect(editor.bio == "Old bio")

        editor.displayName = "Brand After"
        editor.bio = "New bio"
        #expect(await editor.save(target: target, images: [:], removedImages: []))

        let write = try #require(await recorder.writes.first)
        #expect(write["repo"] == .string(record.did))
        #expect(write["swapRecord"] == .string("brand-cid"))
        let value = try #require(write["record"]?.object)
        #expect(value["displayName"] == .string("Brand After"))
        #expect(value["description"] == .string("New bio"))
        #expect(value["pinnedPost"]?.object?["cid"] == .string("pinned-cid"))

        let savedRecord = try #require(editor.savedRecord)
        account.applySavedProfile(savedRecord, pdsURL: try #require(URL(string: "https://pds.brand.test")))
        #expect(account.profile?.displayName == "Brand After")
        #expect(account.profile?.handle == "brand.test")
        #expect(account.profile?.avatar?.absoluteString == "https://pds.brand.test/xrpc/com.atproto.sync.getBlob?did=did:plc:brand&cid=old-avatar-cid")
    }

    @Test("Delegated profile editing refuses writes after unlink or personal account switch")
    @MainActor
    func delegatedProfileEditRejectsUnlinkOrOwnerChange() async throws {
        let defaults = try #require(UserDefaults(suiteName: "DelegatedAccountsTests-\(UUID())"))
        let registry = DelegatedAccountRegistry(defaults: defaults)
        let owner = "did:plc:owner"
        var activeOwner: String? = owner
        let record = DelegatedAccountRecord(did: "did:plc:brand", slot: "slot-2")
        try registry.add(record, ownerDID: owner)

        let baseStore = MemoryStore()
        let recorder = DelegatedProfileRecorder()
        let account = try await signedInDelegatedAccount(record: record, baseStore: baseStore) { try await recorder.send($0) }
        let model = DelegatedAccountsModel(ownerDID: owner, registry: registry, keychain: baseStore, currentOwnerDID: { activeOwner })

        let target = ProfileEditorModel.Target.delegated(account: account, model: model)
        let editor = ProfileEditorModel()
        await editor.load(target: target)
        #expect(editor.isLoaded)

        activeOwner = "did:plc:other-owner"
        #expect(!(await editor.save(target: target, images: [:], removedImages: [])))
        #expect(await recorder.writes.isEmpty)

        activeOwner = owner
        registry.remove(did: record.did, ownerDID: owner)
        #expect(!(await editor.save(target: target, images: [:], removedImages: [])))
        #expect(await recorder.writes.isEmpty)
    }
}
