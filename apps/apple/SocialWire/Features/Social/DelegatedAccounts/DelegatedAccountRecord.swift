import Foundation

/// A linked delegated account as persisted for its personal owner.
/// `slot` names the account's Keychain namespace; it never changes after linking.
struct DelegatedAccountRecord: Codable, Hashable, Identifiable {
    let did: String
    let slot: String

    var id: String { did }
}
