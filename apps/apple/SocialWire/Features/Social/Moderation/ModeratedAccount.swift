import Foundation

struct ModeratedAccount: Decodable, Identifiable, Equatable, Sendable {
    struct Viewer: Decodable, Equatable, Sendable {
        let blocking: String?
    }

    let did: String
    let handle: String
    let displayName: String?
    let avatar: URL?
    let viewer: Viewer?

    var id: String { did }

    var name: String {
        guard let displayName, !displayName.isEmpty else { return handle }
        return displayName
    }
}
