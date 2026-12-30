import Feeds
import SwiftUI

struct TimelinePostCardView: View {
    @Environment(\.socialTerms) private var terms
    let post: TimelinePost
    @Environment(AppServices.self) private var services
    var threadPosition: (position: Int, total: Int)? = nil
    var onOpenThread: (() -> Void)? = nil
    var showsReplyAttribution = true
    var isModeratedByParent = false
    var isShiny = false
    var sourceFeed: PinnedFeed?
    var reposters: [TimelineAuthor]?
    @ScaledMetric(relativeTo: .body) private var avatarSize = 44.0

    var body: some View {
        if isModeratedByParent {
            postContent
        } else {
            SocialModerationGate(uri: post.uri, author: post.author, labels: post.labels) {
                postContent
            }
        }
    }

    private var postContent: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let sourceFeed {
                RouteLink(route: .feed(sourceFeed.uri)) {
                    HStack(spacing: 6) {
                        ReplyingToAvatarView(avatarURL: sourceFeed.avatarURL)
                        Text(verbatim: sourceFeed.name)
                            .lineLimit(1)
                    }
                    .font(.caption.bold())
                    .foregroundStyle(.primary)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(Color.yellow.opacity(0.26), in: .capsule)
                    .overlay { Capsule().stroke(Color.yellow.opacity(0.65), lineWidth: 1) }
                }
                .padding(.leading, 52)
                .accessibilityLabel("From saved feed \(sourceFeed.name)")
                .accessibilityHint("Opens the feed")
            }

            ForEach(reposters ?? [post.repostedBy].compactMap { $0 }) { repostedBy in
                ProfileAttributionChip(
                    title: "Reposted by",
                    avatarURL: repostedBy.avatarURL,
                    handle: repostedBy.handle
                )
                .padding(.leading, 52)
            }

            if showsReplyAttribution, let replyingTo = post.replyingTo {
                ProfileAttributionChip(
                    title: "Replying to",
                    avatarURL: replyingTo.avatarURL,
                    handle: replyingTo.handle
                )
                .padding(.leading, 52)
            }

            HStack(alignment: .top, spacing: 10) {
                TimelineAvatarView(
                    avatarURL: post.author.avatarURL,
                    actor: post.author.did,
                    isLiveStreaming: post.author.isLiveStreaming
                )
                .anchorPreference(key: ThreadAvatarBoundsKey.self, value: .bounds) {
                    [post.id: $0]
                }

                VStack(alignment: .leading, spacing: 6) {
                    threadNavigationArea {
                        let rootTopic = (post.replyParentURI == nil && post.replyRootURI == nil)
                            ? services.postManagement.topics[post.uri]
                            : nil
                        VStack(alignment: .leading, spacing: 2) {
                            if let rootTopic {
                                ViewThatFits(in: .horizontal) {
                                    HStack(alignment: .center, spacing: 5) {
                                        AccountDisplayNameView(author: post.author)
                                            .fixedSize(horizontal: true, vertical: false)
                                        PostTopicBadgeView(topic: rootTopic)
                                            .fixedSize(horizontal: true, vertical: false)
                                        if isShiny {
                                            Spacer(minLength: 4)
                                            ShinyCornerSparklesView()
                                        }
                                        Text(
                                            post.createdAt,
                                            format: .relative(presentation: .named, unitsStyle: .abbreviated)
                                        )
                                        .foregroundStyle(.tertiary)
                                        .lineLimit(1)
                                        .fixedSize(horizontal: true, vertical: false)
                                    }

                                    VStack(alignment: .leading, spacing: 3) {
                                        HStack(alignment: .firstTextBaseline, spacing: 5) {
                                            AccountDisplayNameView(author: post.author)
                                            if isShiny {
                                                Spacer(minLength: 4)
                                                ShinyCornerSparklesView()
                                            }
                                            Text(
                                                post.createdAt,
                                                format: .relative(presentation: .named, unitsStyle: .abbreviated)
                                            )
                                            .foregroundStyle(.tertiary)
                                            .lineLimit(1)
                                        }
                                        PostTopicBadgeView(topic: rootTopic)
                                    }
                                }
                            } else {
                                HStack(alignment: .firstTextBaseline, spacing: 5) {
                                    AccountDisplayNameView(author: post.author)
                                    if isShiny {
                                        Spacer(minLength: 4)
                                        ShinyCornerSparklesView()
                                    }
                                    Text(
                                        post.createdAt,
                                        format: .relative(presentation: .named, unitsStyle: .abbreviated)
                                    )
                                    .foregroundStyle(.tertiary)
                                    .lineLimit(1)
                                }
                            }
                            HStack(spacing: 5) {
                                Text(verbatim: "@\(post.author.handle)")
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                                    .truncationMode(.tail)
                                if services.postManagement.mutualDIDs.contains(post.author.did) {
                                    FollowBadge(isFollowing: true)
                                }
                            }
                        }
                        .font(.subheadline)

                        AccountLabelsView(
                            author: post.author,
                            moderationLabels: post.labels,
                            excludingShinyLabel: isShiny
                        )

                        let edit = services.postManagement.edits[post.uri]
                        let extendedBody = edit == nil ? services.postManagement.extendedBodies[post.uri] : nil
                        RichPostTextView(
                            text: edit?.text ?? post.text,
                            facets: edit?.facets ?? post.facets,
                            embeddedURL: post.externalEmbed?.uri,
                            extendedBody: extendedBody
                        )
                            // Reserve the badge width before its asynchronous metadata arrives.
                            .padding(.trailing, post.replyCount > 0 || post.replyRootURI != nil || threadPosition != nil ? 58 : 0)
                            .overlay(alignment: .bottomTrailing) {
                                if let threadPosition {
                                    ThreadDepthChip(
                                        position: threadPosition.position,
                                        total: threadPosition.total
                                    )
                                    .fixedSize()
                                    .offset(y: 2)
                                }
                            }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }

            if let edit = services.postManagement.edits[post.uri] {
                PostEditHistoryButton(edit: edit)
            }

            CashtagCardsView(
                text: services.postManagement.edits[post.uri]?.text ?? services.postManagement.extendedBodies[post.uri]?.plainText ?? post.text,
                facets: services.postManagement.edits[post.uri]?.facets ?? post.facets
            )
            .padding(.leading, avatarSize + 10)

            let quotedWebTile = services.postManagement.quotedWebTiles[post.uri]
            if !post.images.isEmpty || post.video != nil || post.externalEmbed != nil || post.quote != nil || quotedWebTile != nil {
                VStack(alignment: .leading, spacing: 6) {
                    if !post.images.isEmpty {
                        PostImagesView(images: post.images)
                    }

                    if let video = post.video {
                        TimelineVideoView(video: video)
                    }

                    if let externalEmbed = post.externalEmbed {
                        ExternalEmbedView(
                            embed: externalEmbed,
                            webTileOverride: services.postManagement.externalWebTiles[post.uri]
                        )
                    }

                    if let quote = post.quote {
                        QuotedPostView(quote: quote)
                    } else if let quotedWebTile {
                        QuotedWebTileEmbedView(reference: quotedWebTile)
                    }
                }
                .padding(.leading, avatarSize + 10)
            }
        }
        .contentShape(.rect)
        .background {
            // The parent owns only otherwise-unused card space. Embedded quote,
            // media, and link controls keep their own foreground hit regions.
            if let onOpenThread {
                Button(action: onOpenThread) {
                    Rectangle().fill(.clear)
                        .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityHidden(true)
            }
        }
    }

    @ViewBuilder
    private func threadNavigationArea<Content: View>(@ViewBuilder content: () -> Content) -> some View {
        if let onOpenThread {
            VStack(alignment: .leading, spacing: 6, content: content)
                .contentShape(.rect)
                .onTapGesture(perform: onOpenThread)
                .accessibilityAddTraits(.isButton)
                .accessibilityAction { onOpenThread() }
                .accessibilityHint("Opens the \(terms.post.rawValue.lowercased()) thread")
        } else {
            VStack(alignment: .leading, spacing: 6, content: content)
        }
    }
}
