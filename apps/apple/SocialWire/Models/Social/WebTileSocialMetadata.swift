import Feeds
import Foundation

struct WebTileSizing: Codable, Hashable, Sendable {
    let width: Int?
    let height: Int?
    let minWidth: Int?
    let minHeight: Int?
    let maxWidth: Int?
    let maxHeight: Int?
    let fit: String?
}

struct WebTileMedia: Codable, Hashable, Sendable {
    let path: String
    let cid: String
    let contentType: String
    let sizes: String?
    let label: String?
}

struct WebTileResource: Codable, Hashable, Sendable {
    let path: String
    let cid: String
    let size: Int
    let contentType: String
    let headers: [String: String]?
}

struct WebTileSocialMetadata: Codable, Hashable, Sendable {
    let uri: String
    let did: String
    let rkey: String
    let cid: String?
    let manifestCid: String?
    let name: String
    let shortName: String?
    let description: String?
    let categories: [String]?
    let themeColor: String?
    let backgroundColor: String?
    let sizing: WebTileSizing?
    let icon: WebTileMedia?
    let screenshot: WebTileMedia?
    let resources: [WebTileResource]
    let totalSize: Int
    let fallbackUrl: String

    var isValid: Bool {
        guard !name.isEmpty,
              did.hasPrefix("did:"),
              WebTileReference.parse(uri) != nil,
              let fallback = URL(string: fallbackUrl),
              fallback.scheme?.lowercased() == "https",
              fallback.user == nil, fallback.password == nil,
              totalSize >= 0,
              resources.contains(where: { $0.path == "/" }) else {
            return false
        }
        return resources.allSatisfy { $0.path.hasPrefix("/") && !$0.cid.isEmpty && $0.size >= 0 }
    }

    var fallbackURL: URL {
        URL(string: fallbackUrl) ?? URL(string: "https://appmosphe.re/")!
    }

    func resource(forPath path: String) -> WebTileResource? {
        resources.first { $0.path == path }
    }
}
