import Feeds
import Foundation
import Observation

/// Holds one delegated account's Home timeline, pinned feeds, and Social services so switching
/// accounts on Home preserves scroll positions and pinned feeds without bleeding into the
/// personal viewer's models.
@MainActor
@Observable
final class DelegatedHomeFeedContext {
    let record: DelegatedAccountRecord
    let account: DelegatedAccount
    let services: AppServices
    let feeds: HomeFeedsModel
    let pinnedFeeds: PinnedFeedsModel

    init(
        account: DelegatedAccount,
        appViewService: String,
        articleEmbed: @escaping StandardSiteMetadataModel.ArticleLookup,
        linkPreview: @escaping @Sendable (URL) async -> ComposerLinkPreviewMetadata?
    ) {
        self.record = account.record
        self.account = account
        let services = SocialServicesFactory.make(
            xrpc: account.xrpc,
            viewerDID: account.did,
            appViewService: appViewService,
            articleEmbed: articleEmbed,
            linkPreview: linkPreview
        )
        self.services = services
        self.feeds = HomeFeedsModel(
            homeSource: services.timelineSource,
            sourceFactory: services.feedTimelineSource
        )
        self.pinnedFeeds = PinnedFeedsModel(source: services.pinnedFeedsSource)
    }
}
