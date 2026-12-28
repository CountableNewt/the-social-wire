import ATProtoCore
import Feeds
import SwiftUI

struct TimelinePostRow: View {
    let post: TimelinePost
    var showsReplyAttribution = true
    var sourceFeed: PinnedFeed?
    var reposters: [TimelineAuthor]?

    @Environment(AppServices.self) private var services
    @Environment(\.routeNavigator) private var navigator
    @Environment(ThreadPositionStore.self) private var threadPositions
    @ScaledMetric(relativeTo: .body) private var avatarSize = 44.0

    var body: some View {
        if !services.postManagement.deleted.contains(post.uri) {
            let shinyLabel = ShinyPostLabel.activeLabel(in: post.labels, moderation: services.moderation.snapshot)
            SocialModerationGate(uri: post.uri, author: post.author, labels: post.labels) {
                if let shinyLabel {
                    ShinyPostFolioView(post: post, shinyLabel: shinyLabel) {
                        rowContent(isShiny: true)
                    }
                    .accessibilityElement(children: .contain)
                    .task(id: post.uri) {
                        await threadPositions.load(for: post)
                    }
                } else {
                    rowContent(isShiny: false)
                        .padding(.vertical, 6)
                        .accessibilityElement(children: .contain)
                        .task(id: post.uri) {
                            await threadPositions.load(for: post)
                        }
                }
            }
        }
    }

    private func rowContent(isShiny: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            TimelinePostCardView(
                post: post,
                threadPosition: threadPositions.position(for: post.uri),
                onOpenThread: openThreadAction,
                showsReplyAttribution: showsReplyAttribution,
                isModeratedByParent: true,
                isShiny: isShiny,
                sourceFeed: sourceFeed,
                reposters: reposters
            )

            PostActionsView(post: post)
                .padding(.leading, avatarSize + 10)
                .padding(.top, 8)
                .padding(.bottom, 4)
        }
    }

    private var openThreadAction: (() -> Void)? {
        guard let uri = try? ATProtoCore.ATURI(post.uri), navigator != nil else { return nil }
        return {
            Task { @MainActor in
                await Task.yield()
                navigator?(.thread(uri))
            }
        }
    }
}
