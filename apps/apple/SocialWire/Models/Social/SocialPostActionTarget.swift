import Foundation

/// Viewer state must come from the selected actor, never from the personal timeline's row.
struct SocialPostActionTarget {
    let likeURI: String?
    let repostURI: String?
    let bookmarked: Bool

    init(data: Data, uri: String, cid: String) throws {
        let root = try JSONDecoder().decode(JSONValue.self, from: data)
        guard let thread = root.object?["thread"]?.object,
              thread["$type"]?.string == "app.bsky.feed.defs#threadViewPost",
              let post = thread["post"]?.object, post["uri"] == .string(uri), post["cid"] == .string(cid) else {
            throw SocialWireError.badResponse(String(localized: "This post changed or is unavailable."))
        }
        let authorViewer = post["author"]?.object?["viewer"]?.object ?? [:]
        guard authorViewer["blocking"]?.string == nil, authorViewer["blockedBy"] != .bool(true),
              authorViewer["muted"] != .bool(true) else {
            throw SocialWireError.badResponse(String(localized: "This post is unavailable for this account."))
        }
        let viewer = post["viewer"]?.object ?? [:]
        likeURI = viewer["like"]?.string
        repostURI = viewer["repost"]?.string
        bookmarked = viewer["bookmarked"] == .bool(true)
    }

    func isActive(_ action: SocialPostAccountAction) -> Bool {
        switch action {
        case .like: likeURI != nil
        case .repost: repostURI != nil
        case .bookmark: bookmarked
        case .reply, .quote: false
        }
    }
}
