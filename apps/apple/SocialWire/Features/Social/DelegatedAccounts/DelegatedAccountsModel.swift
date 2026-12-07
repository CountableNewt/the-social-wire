import Foundation
import Observation

/// The personal account's linked delegated accounts on this device.
///
/// Mirrors web Delegated Accounts: each linked account authorizes in its own login flow with
/// the same PDS-aware scopes as personal sign-in. Every operation re-checks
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

    func reloadLinkedAccounts() {
        guard Self.isEnabled, currentOwnerDID() == ownerDID else { return }
        let existing = Dictionary(uniqueKeysWithValues: accounts.map { ($0.did, $0) })
        accounts = registry.accounts(ownerDID: ownerDID).map { record in
            if let account = existing[record.did], account.record == record { return account }
            return DelegatedAccount(record: record, keychain: keychain)
        }
    }

    func isCurrent(_ account: DelegatedAccount) -> Bool {
        currentOwnerDID() == ownerDID && registry.accounts(ownerDID: ownerDID).contains(account.record)
    }

    func restore() async {
        guard Self.isEnabled, currentOwnerDID() == ownerDID else { return }
        reloadLinkedAccounts()
        for account in accounts where !account.isSignedIn {
            await account.restoreSession()
        }
        for account in accounts where account.profile == nil {
            await account.loadProfile()
        }
    }

    /// Opens the delegated account's own login flow. The personal session is untouched.
    func link(handle: String) async -> Bool {
        await authorize(handle: handle, replacing: nil)
    }

    func reauthorize(_ account: DelegatedAccount) async -> Bool {
        await authorize(handle: account.did, replacing: account.record)
    }

    private func authorize(handle rawHandle: String, replacing expected: DelegatedAccountRecord?) async -> Bool {
        guard !isLinking, currentOwnerDID() == ownerDID else { return false }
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
            try await pending.signIn(handle: handle, requireDelegatedSpace: true)
            guard currentOwnerDID() == ownerDID else { throw DelegatedAccountError.accountChanged }
            guard let did = pending.session?.did else { return false }
            let linked = DelegatedAccountRecord(did: did, slot: record.slot)
            let account = DelegatedAccount(record: linked, keychain: keychain)
            await account.auth.restoreSession()
            guard currentOwnerDID() == ownerDID else { throw DelegatedAccountError.accountChanged }
            guard account.isSignedIn else { throw DelegatedAccountError.sessionUnavailable }
            let previousRecord = registry.accounts(ownerDID: ownerDID).first { $0.did == did }
            try registry.add(linked, ownerDID: ownerDID, replacing: expected)
            if let previousRecord {
                let previous = accounts.first { $0.record == previousRecord } ?? DelegatedAccount(record: previousRecord, keychain: keychain)
                previous.auth.signOut()
            }
            accounts.removeAll { $0.did == did }
            accounts.append(account)
            await account.loadProfile()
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
