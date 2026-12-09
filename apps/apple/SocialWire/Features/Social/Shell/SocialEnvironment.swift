import Feeds
import Foundation
import Navigation
import Observation

/// Everything Quill's views expect in the environment, scoped to one signed-in viewer.
///
/// The Social and DMs tabs share this instance so notification badges, pinned feeds, and
/// thread positions agree across tabs. It is rebuilt when the viewer DID changes, so a new
/// account never inherits another account's navigation or cached timelines.
@MainActor
@Observable
final class SocialEnvironment {
    let viewerDID: String
    let services: AppServices
    let router = SceneRouter()
    let feeds: HomeFeedsModel
    let pinnedFeeds: PinnedFeedsModel
    let threadPositions: ThreadPositionStore
    /// Survives section switches so Notifications reopens with its rows instead of reloading.
    let notifications = NotificationsModel()
    /// Delegated accounts this viewer can compose as; empty unless the release gate is open.
    let delegatedAccounts: DelegatedAccountsModel
    /// Skej scheduling for this viewer; its screens stay behind the native tools release gate.
    let scheduling: SchedulingModel
    /// Live posts for the composer's keyboard bar; behind the native tools release gate.
    let livePosts: LivePostModel
    /// Bookmarks and Lists have no Quill tab, so their stacks live alongside the router's.
    let bookmarksStack = RouteStack()
    let listsStack = RouteStack()
    var selectedSection = SocialSection.feeds
    /// Badge count the Notifications list was last refreshed for.
    @ObservationIgnored private var notificationsRefreshedForBadgeCount: Int?

    init(viewerDID: String, services: AppServices, gateway: SocialWireGatewayClient,
         xrpc: XRPCClient, auth: ATProtoOAuthService, delegatedAccounts: DelegatedAccountsModel) {
        self.viewerDID = viewerDID
        self.services = services
        self.delegatedAccounts = delegatedAccounts
        let resolver = ATProtoResolver()
        let resolveHandle: PostFacetEncoder.HandleResolver = { try? await resolver.resolveDID(handleOrDID: $0) }
        scheduling = SchedulingModel(client: SkejSchedulingClient(gateway: gateway, viewerDID: viewerDID, resolveHandle: resolveHandle))
        livePosts = LivePostModel(client: LivePostClient(xrpc: xrpc, did: viewerDID, resolveHandle: resolveHandle, pdsURL: { [weak auth] in auth?.session?.pdsURL }))
        feeds = HomeFeedsModel(
            homeTimeline: TimelineModel(source: services.timelineSource),
            sourceFactory: services.feedTimelineSource
        )
        pinnedFeeds = PinnedFeedsModel(source: services.pinnedFeedsSource)
        threadPositions = ThreadPositionStore(source: services.postThreadSource)
    }

    /// Refreshes the unread badge and, when it changed or nothing is loaded, the newest
    /// Notifications page and its previews, so opening Notifications paints current rows.
    func refreshActivity() async {
        await services.notificationBadge.refresh()
        let count = services.notificationBadge.unreadCount
        guard notifications.notifications.isEmpty || notificationsRefreshedForBadgeCount != count else { return }
        guard await notifications.refreshLatest(using: services.appViewRequest) else { return }
        notificationsRefreshedForBadgeCount = count
        await notifications.prefetchPostPreviews(using: services.appViewRequest)
    }

    func stack(for section: SocialSection) -> RouteStack {
        switch section {
        case .feeds: router.stack(for: .home) ?? bookmarksStack
        case .notifications: router.stack(for: .notifications) ?? bookmarksStack
        case .explore: router.stack(for: .search) ?? bookmarksStack
        case .bookmarks: bookmarksStack
        case .lists: listsStack
        }
    }

    var messagesStack: RouteStack {
        router.stack(for: .chat) ?? listsStack
    }
}
