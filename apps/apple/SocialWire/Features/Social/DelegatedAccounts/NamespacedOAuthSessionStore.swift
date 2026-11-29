import Foundation

/// Gives each delegated account its own Keychain entries alongside the personal session.
///
/// `ATProtoOAuthService` stores tokens, the DPoP key, and the issuing client under fixed keys.
/// Prefixing every key with a per-account slot lets a second service instance hold a fully
/// independent session without touching the personal account's entries.
struct NamespacedOAuthSessionStore: OAuthSessionStoring {
    let base: any OAuthSessionStoring
    let namespace: String

    func string(for key: String) -> String? { base.string(for: namespaced(key)) }
    func set(_ value: String, for key: String) { base.set(value, for: namespaced(key)) }
    func remove(_ key: String) { base.remove(namespaced(key)) }

    private func namespaced(_ key: String) -> String { "delegated.\(namespace).\(key)" }
}
