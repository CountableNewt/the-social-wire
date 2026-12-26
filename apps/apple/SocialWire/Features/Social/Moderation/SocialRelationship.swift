import Foundation

/// The viewer's own mute and block choices for one account.
struct SocialRelationship: Equatable, Sendable {
    var isMuted = false
    var isMutedByList = false
    var blockingURI: String?
    var isBlockedByList = false

    var isBlocked: Bool { blockingURI != nil || isBlockedByList }
}

extension SocialRelationship {
    /// Reads `app.bsky.actor.defs#viewerState`. Partial viewer objects are ignored.
    init?(viewer: [String: JSONValue]) {
        guard case let .bool(muted)? = viewer["muted"] else { return nil }
        self.init(
            isMuted: muted,
            isMutedByList: viewer["mutedByList"]?.object != nil,
            blockingURI: viewer["blocking"]?.string,
            isBlockedByList: viewer["blockingByList"]?.object != nil
        )
    }
}
