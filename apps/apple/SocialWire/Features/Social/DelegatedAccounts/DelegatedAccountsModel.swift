import Foundation
import Observation

/// The personal account's linked delegated accounts on this device.
///
/// Mirrors web Delegated Accounts: each linked account authorizes in its own login flow with
/// composing-only scopes, the personal session never changes, and every operation re-checks
/// that the same personal owner is still signed in.
@MainActor
@Observable
final class DelegatedAccountsModel {
    let ownerDID: String
    private(set) var accounts: [DelegatedAccount] = []
    private(set) var isLinking = false
    var errorMessage: String?

    private let registry: DelegatedAccountRegistry
    private let keychain: any OAuthSessionStoring
    private let currentOwnerDID: () -> String?

    init(
        ownerDID: String,
        registry: DelegatedAccountRegistry = DelegatedAccountRegistry(),
        keychain: any OAuthSessionStoring = KeychainStore(),
        currentOwnerDID: @escaping () -> String?
    ) {
        self.ownerDID = ownerDID
        self.registry = registry
        self.keychain = keychain
        self.currentOwnerDID = currentOwnerDID
    }

    static var isEnabled: Bool { SocialWireAPIEnvironment.brandAccountsEnabled }

    func restore() async {
        guard Self.isEnabled, currentOwnerDID() == ownerDID else { return }
        let existing = Dictionary(uniqueKeysWithValues: accounts.map { ($0.did, $0) })
        accounts = registry.accounts(ownerDID: ownerDID).map { record in
            existing[record.did] ?? DelegatedAccount(record: record, keychain: keychain)
        }
        for account in accounts where !account.isSignedIn {
            await account.auth.restoreSession()
        }
        for account in accounts where account.profile == nil {
            await account.loadProfile()
        }
    }

    /// Opens the delegated account's own login flow. The personal session is untouched.
    func link(handle rawHandle: String) async -> Bool {
        let handle = rawHandle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard Self.isEnabled else { errorMessage = DelegatedAccountError.unavailable.localizedDescription; return false }
        guard !handle.isEmpty, handle != ownerDID else {
            errorMessage = DelegatedAccountError.personalAccount.localizedDescription
            return false
        }
        isLinking = true
        defer { isLinking = false }
        let record = DelegatedAccountRecord(did: "", slot: UUID().uuidString)
        let pending = ATProtoOAuthService(keychain: NamespacedOAuthSessionStore(base: keychain, namespace: record.slot))
        do {
            errorMessage = nil
            try await pending.signIn(handle: handle, requestedScopes: DelegatedAccountScopes.requested)
            guard currentOwnerDID() == ownerDID else { throw DelegatedAccountError.accountChanged }
            guard let did = pending.session?.did else { return false }
            let linked = DelegatedAccountRecord(did: did, slot: record.slot)
            do {
                try registry.add(linked, ownerDID: ownerDID)
            } catch {
                pending.signOut()
                throw error
            }
            let account = DelegatedAccount(record: linked, keychain: keychain)
            await account.auth.restoreSession()
            await account.loadProfile()
            accounts.removeAll { $0.did == did }
            accounts.append(account)
            return true
        } catch {
            pending.signOut()
            if !ATProtoOAuthService.isUserCancellation(error) { errorMessage = error.localizedDescription }
            return false
        }
    }

    /// Removes the account from this device and revokes its authorization. Like web, the
    /// account leaves the list before revocation is awaited, so it can't be used meanwhile.
    func unlink(_ account: DelegatedAccount) async {
        registry.remove(did: account.did, ownerDID: ownerDID)
        accounts.removeAll { $0.did == account.did }
        await account.auth.revokeAndSignOut()
    }
}
