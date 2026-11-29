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

    init(viewerDID: String, services: AppServices, gateway: SocialWireGatewayClient,
         xrpc: XRPCClient, auth: ATProtoOAuthService, currentOwnerDID: @escaping () -> String?) {
        self.viewerDID = viewerDID
        self.services = services
        delegatedAccounts = DelegatedAccountsModel(ownerDID: viewerDID, currentOwnerDID: currentOwnerDID)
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
