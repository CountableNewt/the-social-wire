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

    @Test("Delegated scopes are composing-only and declared in the shared catalog")
    @MainActor
    func scopesStayInsideCatalog() {
        let requested = Set(DelegatedAccountScopes.requested.split(separator: " ").map(String.init))
        let catalog = Set(ATProtoOAuthService.featureScopeCatalog.split(separator: " ").map(String.init))
        #expect(requested.isSubset(of: catalog))
        #expect(requested.contains("repo:app.bsky.feed.post?action=create&action=delete"))
        #expect(requested.contains("rpc:app.bsky.actor.getProfile?aud=did:web:api.bsky.app%23bsky_appview"))
        #expect(!requested.contains { $0.hasPrefix("repo:app.thesocialwire.") || $0.hasPrefix("rpc:chat.") })
        #expect(!requested.contains("repo:app.bsky.graph.follow?action=create&action=delete"))
    }
}
