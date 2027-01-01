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
    let terminologyStore: SocialTerminologyStore
    var savedFeedPosts: Bool {
        get { terminologyStore.savedFeedPosts }
        set { terminologyStore.savedFeedPosts = newValue }
    }
    var terminology: SocialTerminology {
        get { terminologyStore.selection }
        set { terminologyStore.selection = newValue }
    }
    let services: AppServices
    let marketCharts: MarketChartCache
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
    /// Selected delegated account DID for Social Home; `nil` selects the personal account.
    var selectedHomeAccountDID: String?
    /// Per-viewer toggle controlling whether the Home account switcher is shown.
    var showsHomeAccountSwitcher: Bool {
        didSet {
            HomeAccountSwitcherPreference.setEnabled(showsHomeAccountSwitcher, for: viewerDID)
            if !showsHomeAccountSwitcher {
                selectedHomeAccountDID = nil
            }
        }
    }
    /// Badge count the Notifications list was last refreshed for.
    @ObservationIgnored private var notificationsRefreshedForBadgeCount: Int?
    @ObservationIgnored private let appViewService: String
    @ObservationIgnored private let articleEmbed: StandardSiteMetadataModel.ArticleLookup
    @ObservationIgnored private let linkPreview: @Sendable (URL) async -> ComposerLinkPreviewMetadata?
    @ObservationIgnored private let webTileLookup: WebTileCache.TileLookup
    @ObservationIgnored private let webTileResourceLookup: WebTileCache.ResourceLookup
    @ObservationIgnored private var delegatedHomeContexts: [DelegatedAccountRecord: DelegatedHomeFeedContext] = [:]

    init(viewerDID: String, services: AppServices, gateway: SocialWireGatewayClient,
         xrpc: XRPCClient, auth: ATProtoOAuthService, delegatedAccounts: DelegatedAccountsModel,
         appViewService: String = SocialServicesFactory.appViewService,
         articleEmbed: @escaping StandardSiteMetadataModel.ArticleLookup = { _ in nil },
         linkPreview: @escaping @Sendable (URL) async -> ComposerLinkPreviewMetadata? = { _ in nil },
         webTileLookup: @escaping WebTileCache.TileLookup = { _ in nil },
         webTileResourceLookup: @escaping WebTileCache.ResourceLookup = { _, _ in throw URLError(.unsupportedURL) }) {
        self.viewerDID = viewerDID
        self.terminologyStore = SocialTerminologyStore(viewer: viewerDID) { try await xrpc.personalSpaceClient() }
        self.services = services
        self.marketCharts = MarketChartCache(gateway: gateway, viewerDID: viewerDID)
        self.delegatedAccounts = delegatedAccounts
        self.showsHomeAccountSwitcher = HomeAccountSwitcherPreference.isEnabled(for: viewerDID)
        self.appViewService = appViewService
        self.articleEmbed = articleEmbed
        self.linkPreview = linkPreview
        self.webTileLookup = webTileLookup
        self.webTileResourceLookup = webTileResourceLookup
        let resolver = ATProtoResolver()
        let resolveHandle: PostFacetEncoder.HandleResolver = { try? await resolver.resolveDID(handleOrDID: $0) }
        scheduling = SchedulingModel(client: SkejSchedulingClient(gateway: gateway, viewerDID: viewerDID, resolveHandle: resolveHandle))
        livePosts = LivePostModel(client: LivePostClient(xrpc: xrpc, did: viewerDID, resolveHandle: resolveHandle, pdsURL: { [weak auth] in auth?.session?.pdsURL }))
        feeds = HomeFeedsModel(
            homeSource: services.timelineSource,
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

    var availableHomeDelegatedAccounts: [DelegatedAccount] {
        guard DelegatedAccountsModel.isEnabled else { return [] }
        return delegatedAccounts.accounts.filter(\.isSignedIn)
    }

    var canShowHomeAccountSwitcher: Bool {
        showsHomeAccountSwitcher && !availableHomeDelegatedAccounts.isEmpty
    }

    var activeHomeDelegatedAccount: DelegatedAccount? {
        guard canShowHomeAccountSwitcher, let selectedHomeAccountDID else { return nil }
        return availableHomeDelegatedAccounts.first { $0.did == selectedHomeAccountDID }
    }

    func delegatedHomeContext(for account: DelegatedAccount) -> DelegatedHomeFeedContext {
        if let existing = delegatedHomeContexts[account.record] {
            return existing
        }
        let context = DelegatedHomeFeedContext(
            account: account,
            appViewService: appViewService,
            articleEmbed: articleEmbed,
            linkPreview: linkPreview,
            webTileLookup: webTileLookup,
            webTileResourceLookup: webTileResourceLookup
        )
        delegatedHomeContexts[account.record] = context
        return context
    }

    func reconcileDelegatedHomeAccounts() {
        let validRecords = Set(delegatedAccounts.accounts.filter(\.isSignedIn).map(\.record))
        delegatedHomeContexts = delegatedHomeContexts.filter { validRecords.contains($0.key) }
        if let selectedHomeAccountDID,
           !availableHomeDelegatedAccounts.contains(where: { $0.did == selectedHomeAccountDID }) {
            self.selectedHomeAccountDID = nil
        }
    }

    func markPostDeleted(_ uri: String) {
        services.postManagement.markDeleted(uri)
        for context in delegatedHomeContexts.values {
            context.services.postManagement.markDeleted(uri)
        }
    }

    func markPostEdited(_ uri: String, edit: PostManagementStore.Edit) {
        services.postManagement.markEdited(uri, edit: edit)
        for context in delegatedHomeContexts.values {
            context.services.postManagement.markEdited(uri, edit: edit)
        }
    }
}
