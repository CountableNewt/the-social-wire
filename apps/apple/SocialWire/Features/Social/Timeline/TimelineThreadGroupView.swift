import ATProtoCore
import Feeds
import SwiftUI

/// Only posts already delivered by this feed appear here; opening the thread
/// supplies the rest of the conversation without changing feed membership.
struct TimelineThreadGroupView: View {
    @Environment(\.socialTerms) private var terms
    let group: TimelineThreadGroup
    let index: Int
    var sourceFeed: PinnedFeed?
    var reposters: [TimelineAuthor]?

    @Environment(\.routeNavigator) private var navigator
    @ScaledMetric(relativeTo: .body) private var avatarSize = 44.0
    @State private var openThreadFeedback = 0

    private var isConversation: Bool {
        group.posts.count > 1 || group.hasMissingRoot
    }

    var body: some View {
        let post = group.posts[index]
        VStack(alignment: .leading, spacing: 0) {
            if index == 0, isConversation {
                HStack(spacing: 6) {
                    Label("Thread", systemImage: "bubble.left.and.bubble.right")
                    if group.posts.count > 1 {
                        Text("· \(group.posts.count) \(terms.posts)")
                    }
                }
                .font(.caption.weight(.medium))
                .foregroundStyle(.secondary)
                .padding(.vertical, 8)
                .accessibilityElement(children: .combine)
            }

            VStack(alignment: .leading, spacing: 0) {
                if index > 0 {
                    if post.replyParentURI == group.posts[index - 1].uri {
                        Color.clear
                            .frame(height: 18)
                            .accessibilityHidden(true)
                    } else {
                        // Siblings and missing ancestors must not look like
                        // consecutive links in a reply chain.
                        Divider()
                            .padding(.leading, avatarSize + 10)
                            .padding(.vertical, 6)
                    }
                }

                TimelinePostRow(
                    post: post,
                    showsReplyAttribution: index == 0
                        || post.replyParentURI != group.posts[index - 1].uri,
                    sourceFeed: sourceFeed,
                    reposters: reposters
                )
            }
            .backgroundPreferenceValue(ThreadAvatarBoundsKey.self) { anchors in
                GeometryReader { geometry in
                    if let anchor = anchors[post.id] {
                        ThreadConnectorShape(
                            avatarFrame: geometry[anchor],
                            connectsAbove: index > 0
                                && post.replyParentURI == group.posts[index - 1].uri,
                            connectsBelow: index + 1 < group.posts.count
                                && group.posts[index + 1].replyParentURI == post.uri
                        )
                        .stroke(.quaternary, lineWidth: 2)
                    }
                }
                .allowsHitTesting(false)
                .accessibilityHidden(true)
            }

            if index == group.posts.count - 1, isConversation, let uri = group.threadURI, navigator != nil {
                Button {
                    openThreadFeedback += 1
                    navigator?(.thread(uri))
                } label: {
                    Label(group.hasMissingRoot ? "View Full Thread" : "View Thread",
                          systemImage: "arrow.right")
                        .font(.subheadline.weight(.medium))
                        .padding(.vertical, 10)
                }
                .buttonStyle(.plain)
                .foregroundStyle(.tint)
                .padding(.leading, avatarSize + 10)
                .accessibilityHint("Opens the full conversation, including \(terms.posts.lowercased()) outside this feed")
            }
        }
        .padding(.top, index == 0 && isConversation ? 6 : 0)
        .padding(.bottom, index == group.posts.count - 1 && isConversation ? 6 : 0)
        .sensoryFeedback(.selection, trigger: openThreadFeedback)
    }
}
