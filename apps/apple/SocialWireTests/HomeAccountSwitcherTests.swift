import Foundation
import Testing
@testable import SocialWire

@Suite("Home Account Switcher")
struct HomeAccountSwitcherTests {
    @Test("Preference defaults to enabled and isolates per viewer DID")
    func preferencePerViewer() throws {
        let defaults = try #require(UserDefaults(suiteName: "HomeAccountSwitcherTests-\(UUID())"))
        let alice = "did:plc:alice"
        let bob = "did:plc:bob"

        #expect(HomeAccountSwitcherPreference.isEnabled(for: alice, defaults: defaults))
        #expect(HomeAccountSwitcherPreference.isEnabled(for: bob, defaults: defaults))

        HomeAccountSwitcherPreference.setEnabled(false, for: alice, defaults: defaults)
        #expect(!HomeAccountSwitcherPreference.isEnabled(for: alice, defaults: defaults))
        #expect(HomeAccountSwitcherPreference.isEnabled(for: bob, defaults: defaults))

        HomeAccountSwitcherPreference.setEnabled(true, for: alice, defaults: defaults)
        #expect(HomeAccountSwitcherPreference.isEnabled(for: alice, defaults: defaults))
    }

    final class MemoryStore: OAuthSessionStoring, @unchecked Sendable {
        var values: [String: String] = [:]
        func string(for key: String) -> String? { values[key] }
        func set(_ value: String, for key: String) { values[key] = value }
        func remove(_ key: String) { values[key] = nil }
    }

    @Test("SocialEnvironment resolves active delegated home account and resets when hidden or unlinked")
    @MainActor
    func environmentHomeAccountSelection() async throws {
        let ownerDID = "did:plc:owner-\(UUID().uuidString)"
        let brandDID = "did:plc:brand-\(UUID().uuidString)"
        defer { UserDefaults.standard.removeObject(forKey: HomeAccountSwitcherPreference.storageKey(for: ownerDID)) }

        let defaults = try #require(UserDefaults(suiteName: "HomeAccountSwitcherEnvTests-\(UUID())"))
        let registry = DelegatedAccountRegistry(defaults: defaults)
        let record = DelegatedAccountRecord(did: brandDID, slot: "slot-1")
        try registry.add(record, ownerDID: ownerDID)

        let keychain = MemoryStore()
        let namespaced = NamespacedOAuthSessionStore(base: keychain, namespace: record.slot)
        let session = AuthSession(
            did: brandDID,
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
            "dpopPrivateKey": Data(repeating: 3, count: 32).base64EncodedString(),
            "clientID": ATProtoOAuthConfig.clientID,
        ]
        namespaced.set(
            try JSONSerialization.data(withJSONObject: persisted).base64EncodedString(),
            for: "oauth.session.v2"
        )

        let delegatedModel = DelegatedAccountsModel(
            ownerDID: ownerDID,
            registry: registry,
            keychain: keychain,
            currentOwnerDID: { ownerDID }
        )
        let auth = ATProtoOAuthService(keychain: MemoryStore())
        let xrpc = XRPCClient(auth: auth, resolver: ATProtoResolver())
        let gateway = SocialWireGatewayClient(auth: auth)
        let services = SocialServicesFactory.make(
            xrpc: xrpc,
            viewerDID: ownerDID,
            articleEmbed: { _ in nil },
            linkPreview: { _ in nil }
        )
        let env = SocialEnvironment(
            viewerDID: ownerDID,
            services: services,
            gateway: gateway,
            xrpc: xrpc,
            auth: auth,
            delegatedAccounts: delegatedModel
        )

        // Before delegated accounts are restored, switcher stays hidden.
        #expect(!env.canShowHomeAccountSwitcher)
        #expect(env.activeHomeDelegatedAccount == nil)

        delegatedModel.reloadLinkedAccounts()
        for account in delegatedModel.accounts {
            await account.restoreSession()
        }

        if DelegatedAccountsModel.isEnabled {
            #expect(env.canShowHomeAccountSwitcher)
            env.selectedHomeAccountDID = brandDID
            let active = try #require(env.activeHomeDelegatedAccount)
            #expect(active.did == brandDID)

            // Context is cached per record across lookups.
            let firstContext = env.delegatedHomeContext(for: active)
            let secondContext = env.delegatedHomeContext(for: active)
            #expect(firstContext === secondContext)

            // Hiding the switcher clears the delegated selection and persists the preference.
            env.showsHomeAccountSwitcher = false
            #expect(!env.canShowHomeAccountSwitcher)
            #expect(env.activeHomeDelegatedAccount == nil)
            #expect(env.selectedHomeAccountDID == nil)
            #expect(!HomeAccountSwitcherPreference.isEnabled(for: ownerDID))

            // Re-enabling and unlinking prunes the selection cleanly.
            env.showsHomeAccountSwitcher = true
            env.selectedHomeAccountDID = brandDID
            #expect(env.activeHomeDelegatedAccount?.did == brandDID)
            registry.remove(did: brandDID, ownerDID: ownerDID)
            delegatedModel.reloadLinkedAccounts()
            env.reconcileDelegatedHomeAccounts()
            #expect(env.selectedHomeAccountDID == nil)
            #expect(env.activeHomeDelegatedAccount == nil)
        }
    }
}
