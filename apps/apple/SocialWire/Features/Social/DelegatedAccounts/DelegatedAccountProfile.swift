import Foundation

/// The identity shown for a posting account: chips, rows, and the composer switcher.
struct DelegatedAccountProfile: Decodable, Hashable {
    let did: String
    let handle: String
    let displayName: String?
    let avatar: URL?

    var title: String {
        if let displayName, !displayName.trimmingCharacters(in: .whitespaces).isEmpty { return displayName }
        return "@\(handle)"
    }
}
