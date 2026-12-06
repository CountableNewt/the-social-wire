import Feeds
import SwiftUI

struct ThreadPostRow: View {
    let entry: ThreadEntry
    let threadPosition: (position: Int, total: Int)?

    @Environment(AppServices.self) private var services
    @ScaledMetric(relativeTo: .body) private var avatarSize = 44.0

    var body: some View {
        let post = entry.post

        SocialModerationGate(uri: post.uri, author: post.author, labels: post.labels) {
        if services.postManagement.deleted.contains(post.uri) {
            Label("Post Deleted", systemImage: "trash").foregroundStyle(.secondary)
        } else {
        HStack(alignment: .top, spacing: 8) {
            if entry.depth > 0 {
                ThreadIndicatorView()
            }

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
                                Text(
                                    post.createdAt,
                                    format: .relative(presentation: .named, unitsStyle: .abbreviated)
                                )
                                .foregroundStyle(.tertiary)
                                .lineLimit(1)
                            }
                            Text(verbatim: "@\(post.author.handle)")
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                                .truncationMode(.tail)
                        }
                        .font(.subheadline)

                        AccountLabelsView(
                            author: post.author,
                            moderationLabels: post.labels
                        )

                        RichPostTextView(text: services.postManagement.edits[post.uri]?.text ?? post.text, facets: services.postManagement.edits[post.uri]?.facets ?? post.facets)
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

                CashtagCardsView(text: post.text, facets: post.facets)

                VStack(alignment: .leading, spacing: 8) {
                    if !post.images.isEmpty {
                        PostImagesView(images: post.images)
                    }

                    if let externalEmbed = post.externalEmbed {
                        ExternalEmbedView(embed: externalEmbed)
                    }

                    if let quote = post.quote {
                        QuotedPostView(quote: quote)
                    }

                    PostActionsView(post: post)
                        .padding(.top, 4)
                }
                .padding(.leading, avatarSize + 10)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .padding(.vertical, entry.isFocused ? 10 : 4)
        .accessibilityElement(children: .contain)
        }
        }
    }
}
