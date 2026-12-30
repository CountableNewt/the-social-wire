import Feeds
import Foundation
import Observation

@MainActor
@Observable
final class AppServices {
    nonisolated static let requiredLabelerDID = "did:plc:ar7c4by46qjdydhdevvrndac"
    typealias AppViewRequest = @Sendable (_ nsid: String, _ parameters: [String: String]) async throws -> Data
    typealias PostsByURIsRequest = @Sendable (_ uris: [String]) async throws -> Data
    typealias AppViewProcedure = @Sendable (_ nsid: String, _ body: Data) async throws -> Data
    typealias ChatProcedure = @Sendable (_ nsid: String, _ body: Data) async throws -> Data
    typealias FeedTimelineSourceFactory = @MainActor (PinnedFeed) -> any TimelineSource
    typealias EventRsvpUpdate = @Sendable (
        _ eventURI: String,
        _ eventCID: String,
        _ status: AtmoRsvpStatus?,
        _ existingRkey: String?
    ) async throws -> String?
    typealias StandardSiteRecordUpdate = @Sendable (
        _ targetURI: String,
        _ existingRecordURI: String?
    ) async throws -> String?
    typealias FollowUpdate = @Sendable (
        _ actorDID: String,
        _ existingRecordURI: String?
    ) async throws -> String?
    typealias ExternalEmbedResolver = @Sendable (TimelineExternalEmbed) async -> TimelineExternalEmbed
    typealias LinkPreviewResolver = @Sendable (_ url: URL) async -> ComposerLinkPreview?
    typealias QuotedPostResolver = @Sendable (_ link: BlueskyPostLink) async -> TimelinePost?
    typealias LabelerConfigurationUpdate = @Sendable (
        _ includesBluesky: Bool,
        _ additionalDIDs: [String]
    ) async throws -> Void
    typealias PreferencesUpdate = @Sendable (_ body: Data) async throws -> Void

    let timelineSource: any TimelineSource
    let appViewRequest: AppViewRequest
    let fetchPostsByURIs: PostsByURIsRequest
    let appViewProcedure: AppViewProcedure
    let chatRequest: AppViewRequest
    let chatProcedure: ChatProcedure
    let currentAccountDID: @Sendable () async throws -> String
    let activeLabelerDIDs: @Sendable () async throws -> [String]
    let updateLabelerConfiguration: LabelerConfigurationUpdate
    let preferencesRequest: @Sendable () async throws -> Data
    let preferencesUpdate: PreferencesUpdate
    let feedTimelineSource: FeedTimelineSourceFactory
    let pinnedFeedsSource: any PinnedFeedsSource
    let postThreadSource: any PostThreadSource
    let postManagement: PostManagementStore
    let postPDSRequest: AppViewRequest
    let postPDSProcedure: AppViewProcedure
    /// Sends `com.atproto.moderation` calls to Bluesky Moderation.
    let moderationProcedure: AppViewProcedure
    let postActionSource: MarkdownPostActionSource
    let currentProfile: CurrentProfileModel
    let accountBadgeProfiles: AccountBadgeProfileStore
    let remoteVerifications = RemoteVerificationStore()
    let moderation = SocialModerationStore()
    let notificationBadge: NotificationBadgeModel
    let updateFollow: FollowUpdate
    let resolveExternalEmbed: ExternalEmbedResolver
    let resolveAtmoRsvpDetails: @Sendable (URL) async -> AtmoRsvpEmbedMetadata?
    let resolveStandardSiteArticle: @Sendable (URL) async -> StandardSiteSocialEmbed?
    let resolveWebTile: @Sendable (WebTileReference) async -> WebTileSocialMetadata?
    let loadWebTileResource: @Sendable (_ did: String, _ cid: String) async -> Data?
    let resolveLinkPreview: LinkPreviewResolver
    let resolveQuotedPost: QuotedPostResolver
    let updatePublicationSubscription: StandardSiteRecordUpdate
    let updateDocumentRecommend: StandardSiteRecordUpdate
    let updateEventRsvp: EventRsvpUpdate

    init(
        timelineSource: any TimelineSource,
        appViewRequest: @escaping AppViewRequest,
        appViewProcedure: @escaping AppViewProcedure,
        chatRequest: @escaping AppViewRequest,
        chatProcedure: @escaping ChatProcedure,
        currentAccountDID: @escaping @Sendable () async throws -> String,
        activeLabelerDIDs: @escaping @Sendable () async throws -> [String],
        updateLabelerConfiguration: @escaping LabelerConfigurationUpdate,
        preferencesRequest: @escaping @Sendable () async throws -> Data,
        preferencesUpdate: @escaping PreferencesUpdate,
        feedTimelineSource: @escaping FeedTimelineSourceFactory,
        pinnedFeedsSource: any PinnedFeedsSource,
        postThreadSource: any PostThreadSource,
        postActionSource: MarkdownPostActionSource,
        currentProfile: CurrentProfileModel,
        accountBadgeProfiles: AccountBadgeProfileStore,
        updateFollow: @escaping FollowUpdate,
        resolveExternalEmbed: @escaping ExternalEmbedResolver,
        resolveLinkPreview: @escaping LinkPreviewResolver,
        updatePublicationSubscription: @escaping StandardSiteRecordUpdate,
        updateDocumentRecommend: @escaping StandardSiteRecordUpdate,
        updateEventRsvp: @escaping EventRsvpUpdate,
        postManagement: PostManagementStore? = nil,
        postPDSRequest: @escaping AppViewRequest = { _, _ in throw URLError(.unsupportedURL) },
        postPDSProcedure: @escaping AppViewProcedure = { _, _ in throw URLError(.unsupportedURL) },
        moderationProcedure: @escaping AppViewProcedure = { _, _ in throw URLError(.unsupportedURL) },
        resolveStandardSiteArticle: @escaping @Sendable (URL) async -> StandardSiteSocialEmbed? = { _ in nil },
        resolveWebTile: @escaping @Sendable (WebTileReference) async -> WebTileSocialMetadata? = { _ in nil },
        loadWebTileResource: @escaping @Sendable (_ did: String, _ cid: String) async -> Data? = { _, _ in nil },
        resolveAtmoRsvpDetails: @escaping @Sendable (URL) async -> AtmoRsvpEmbedMetadata? = { _ in nil },
        resolveQuotedPost: @escaping QuotedPostResolver = { _ in nil },
        fetchPostsByURIs: PostsByURIsRequest? = nil
    ) {
        self.postManagement = postManagement ?? PostManagementStore()
        self.postPDSRequest = postPDSRequest
        self.postPDSProcedure = postPDSProcedure
        self.moderationProcedure = moderationProcedure
        self.timelineSource = timelineSource
        self.appViewRequest = appViewRequest
        self.fetchPostsByURIs = fetchPostsByURIs ?? { uris in
            var allPosts: [[String: Any]] = []
            for uri in uris {
                let data = try await appViewRequest("app.bsky.feed.getPosts", ["uris": uri])
                if let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                   let posts = root["posts"] as? [[String: Any]] {
                    allPosts.append(contentsOf: posts)
                }
            }
            return try JSONSerialization.data(withJSONObject: ["posts": allPosts])
        }
        self.appViewProcedure = appViewProcedure
        self.chatRequest = chatRequest
        self.chatProcedure = chatProcedure
        self.currentAccountDID = currentAccountDID
        self.activeLabelerDIDs = activeLabelerDIDs
        self.updateLabelerConfiguration = updateLabelerConfiguration
        self.preferencesRequest = preferencesRequest
        self.preferencesUpdate = preferencesUpdate
        self.feedTimelineSource = feedTimelineSource
        self.pinnedFeedsSource = pinnedFeedsSource
        self.postThreadSource = postThreadSource
        self.postActionSource = postActionSource
        self.currentProfile = currentProfile
        self.accountBadgeProfiles = accountBadgeProfiles
        notificationBadge = NotificationBadgeModel(request: appViewRequest)
        self.updateFollow = updateFollow
        self.resolveExternalEmbed = resolveExternalEmbed
        self.resolveAtmoRsvpDetails = resolveAtmoRsvpDetails
        self.resolveStandardSiteArticle = resolveStandardSiteArticle
        self.resolveWebTile = resolveWebTile
        self.loadWebTileResource = loadWebTileResource
        self.resolveLinkPreview = resolveLinkPreview
        self.resolveQuotedPost = resolveQuotedPost
        self.updatePublicationSubscription = updatePublicationSubscription
        self.updateDocumentRecommend = updateDocumentRecommend
        self.updateEventRsvp = updateEventRsvp
    }
}
