import Foundation

struct WebTileDirectoryItem: Identifiable, Codable, Hashable, Sendable {
    var id: String { uri }

    let uri: String
    let did: String
    let handle: String?
    let rkey: String
    let name: String
    let description: String?
    let categories: [String]?
    let iconUrl: String?
    let screenshotUrl: String?
    let fallbackUrl: String
    let authorDisplayName: String?
    let authorHandle: String?
    let authorAvatarUrl: String?
    let likeCount: Int?
    let createdAt: String?

    var iconURL: URL? { iconUrl.flatMap(URL.init(string:)) }
    var screenshotURL: URL? { screenshotUrl.flatMap(URL.init(string:)) }
    var fallbackURL: URL { URL(string: fallbackUrl) ?? URL(string: "https://appmosphe.re/")! }
    var displayHandle: String? { authorHandle ?? handle }
    var reference: WebTileReference { WebTileReference(uri: uri) }
}

struct WebTileDirectoryPage: Codable, Hashable, Sendable {
    let cursor: String?
    let tiles: [WebTileDirectoryItem]
}
