import Feeds
import SwiftUI

struct ThreadPostRow: View {
    @Environment(\.socialTerms) private var terms
    let entry: ThreadEntry
    let threadPosition: (position: Int, total: Int)?

    @Environment(AppServices.self) private var services
    @ScaledMetric(relativeTo: .body) private var avatarSize = 44.0

    var body: some View {
        let post = entry.post
        let shinyLabel = ShinyPostLabel.activeLabel(in: post.labels, moderation: services.moderation.snapshot)

        SocialModerationGate(uri: post.uri, author: post.author, labels: post.labels, explainsWithheldAuthor: true) {
        if services.postManagement.deleted.contains(post.uri) {
            Label("\(terms.post.rawValue) Deleted", systemImage: "trash").foregroundStyle(.secondary)
        } else {
        HStack(alignment: .top, spacing: 8) {
            if entry.depth > 0 {
                ThreadIndicatorView()
            }

            if let shinyLabel {
                ShinyPostFolioView(post: post, shinyLabel: shinyLabel) {
                    postBody(post: post, isShiny: true)
                }
            } else {
                postBody(post: post, isShiny: false)
            }
        }
        .padding(.vertical, entry.isFocused ? 10 : 4)
        .accessibilityElement(children: .contain)
        }
        }
    }

    private func postBody(post: TimelinePost, isShiny: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 10) {
                TimelineAvatarView(
                    avatarURL: post.author.avatarURL,
                    actor: post.author.did,
                    isLiveStreaming: post.author.isLiveStreaming
                )

                VStack(alignment: .leading, spacing: 8) {
                    VStack(alignment: .leading, spacing: 1) {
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
                        .font(.body)
                        .textSelection(.enabled)
                        .padding(.trailing, threadPosition == nil ? 0 : 58)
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
                .frame(maxWidth: .infinity, alignment: .leading)
            }

            if let edit = services.postManagement.edits[post.uri] { PostEditHistoryButton(edit: edit) }

            CashtagCardsView(
                text: services.postManagement.edits[post.uri]?.text ?? services.postManagement.extendedBodies[post.uri]?.plainText ?? post.text,
                facets: services.postManagement.edits[post.uri]?.facets ?? post.facets
            )
            .padding(.leading, avatarSize + 10)

            VStack(alignment: .leading, spacing: 8) {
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
                } else if let quotedWebTile = services.postManagement.quotedWebTiles[post.uri] {
                    QuotedWebTileEmbedView(reference: quotedWebTile)
                }

                PostActionsView(post: post)
                    .padding(.top, 4)
            }
            .padding(.leading, avatarSize + 10)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}
