import ATProtoCore
import Feeds
import Foundation

extension PinnedFeed {
    /// Loads a feed generator's display name and thumbnail from the App View.
    static func generator(
        _ uri: ATProtoCore.ATURI, request: AppServices.AppViewRequest
    ) async throws -> PinnedFeed {
        let data = try await request("app.bsky.feed.getFeedGenerator", ["feed": uri.description])
        let object = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        guard let view = object?["view"] as? [String: Any],
              let name = view["displayName"] as? String, !name.isEmpty else {
            throw URLError(.cannotParseResponse)
        }
        return PinnedFeed(uri: uri, name: name, avatarURL: (view["avatar"] as? String).flatMap(URL.init(string:)))
    }
}
