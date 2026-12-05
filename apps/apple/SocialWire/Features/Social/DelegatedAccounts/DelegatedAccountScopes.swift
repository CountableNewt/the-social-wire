import Foundation

/// Mirrors web `BRAND_ACCOUNT_OAUTH_SCOPES`: linked accounts consent only to composing and
/// audience engagement, never Reader or Tools writes. Every token is drawn from the shared
/// catalog so it is already declared in the published client metadata.
@MainActor
enum DelegatedAccountScopes {
    private static let readMethods: Set<String> = [
        "app.bsky.actor.getProfile", "app.bsky.actor.searchActors",
        "app.bsky.notification.listNotifications", "app.bsky.notification.getUnreadCount", "app.bsky.notification.updateSeen",
        "app.bsky.feed.getPosts", "app.bsky.feed.getPostThread", "app.bsky.feed.getAuthorFeed", "app.bsky.labeler.getServices",
    ]
    private static let moderationMethods: Set<String> = [
        "app.bsky.actor.getPreferences", "app.bsky.graph.getBlocks", "app.bsky.graph.getMutes",
        "app.bsky.graph.getListMutes", "app.bsky.graph.getListBlocks", "app.bsky.graph.getList",
    ]

    static let requested: String = {
        let catalog = ATProtoOAuthService.featureScopeCatalog.split(separator: " ").map(String.init)
        let appView = "?aud=did:web:api.bsky.app%23bsky_appview"
        let rpc = catalog.filter { scope in
            guard scope.hasPrefix("rpc:"), scope.hasSuffix(appView) else { return false }
            let method = String(scope.dropFirst(4).prefix { $0 != "?" })
            return readMethods.contains(method) || moderationMethods.contains(method) || method.hasPrefix("app.bsky.draft.")
        }
        return ([
            "atproto",
            "repo:app.bsky.feed.post?action=create&action=delete",
            "repo:app.bsky.feed.like?action=create&action=delete",
            "repo:app.bsky.feed.repost?action=create&action=delete",
            "blob:image/*",
        ] + rpc).joined(separator: " ")
    }()
}
