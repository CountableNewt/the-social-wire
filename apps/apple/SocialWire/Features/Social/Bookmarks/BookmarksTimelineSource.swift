import Feeds
import Foundation

/// Reads the viewer's Bluesky bookmarks as a timeline.
///
/// `app.bsky.bookmark.getBookmarks` wraps each post in a bookmark view. Reshaping the page
/// into `getTimeline`'s `{ feed: [{ post }] }` form lets QuillKit's timeline decoder and the
/// shared post rows render bookmarks exactly like any other feed. Blocked or deleted
/// subjects are omitted.
enum BookmarksTimelineSource {
    static func make(request: @escaping AppServices.AppViewRequest) -> any TimelineSource {
        ATProtoTimelineSource { parameters in
            let data = try await request("app.bsky.bookmark.getBookmarks", parameters)
            return try reshape(data)
        }
    }

    static func reshape(_ data: Data) throws -> Data {
        guard var object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw URLError(.cannotParseResponse)
        }
        let bookmarks = object.removeValue(forKey: "bookmarks") as? [[String: Any]] ?? []
        object["feed"] = bookmarks.compactMap { bookmark -> [String: Any]? in
            guard let item = bookmark["item"] as? [String: Any],
                  (item["$type"] as? String) ?? "app.bsky.feed.defs#postView" == "app.bsky.feed.defs#postView",
                  item["record"] != nil
            else { return nil }
            return ["post": item]
        }
        return try JSONSerialization.data(withJSONObject: object)
    }
}
