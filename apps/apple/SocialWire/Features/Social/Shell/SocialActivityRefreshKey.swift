/// Restarts the Social activity refresh when the account or foreground state changes.
struct SocialActivityRefreshKey: Equatable {
    let viewerDID: String?
    let isActive: Bool
    var proxy: String = ContentProviderPreferences.blueskyProxy
}
