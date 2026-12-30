import ATProtoCore
import Feeds
import Navigation
import SwiftUI

/// Topic page displaying posts from `social.eurosky.topic.getTopicPosts` hydrated
/// through the viewer's AppView, along with 7-day counts, feed pinning, and topic compose.
struct EuroskyTopicRouteView: View {
    let topic: String

    @Environment(\.socialTerms) private var terms
    @Environment(AppServices.self) private var services
    @Environment(PinnedFeedsModel.self) private var pinnedFeeds
    @Environment(\.routeNavigator) private var navigator
    @State private var timeline: TimelineModel?
    @State private var info: EuroskyTopicView?
    @State private var isUpdatingPin = false
    @State private var pinErrorMessage: String?
    @State private var showsComposer = false

    private var displayTitle: String {
        let fallback = EuroskyTopicTag.clean(topic)
        return info?.displayName ?? (fallback.isEmpty ? topic : fallback)
    }

    private var feedATURI: ATProtoCore.ATURI? {
        guard let feed = info?.feed else { return nil }
        return try? ATProtoCore.ATURI(feed)
    }

    private var isPinned: Bool {
        guard let feedATURI else { return false }
        return pinnedFeeds.isSubscribed(to: feedATURI.description)
    }

    var body: some View {
        Group {
            if let timeline {
                topicContent(timeline: timeline)
            } else {
                ProgressView("Loading Topic")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .roundedNavigationTitle("\(displayTitle)")
        .toolbar {
            if let feedATURI {
                ToolbarItem(placement: .primaryAction) {
                    Button {
                        Task { await togglePin(feedURI: feedATURI) }
                    } label: {
                        Label(
                            isPinned ? "Unpin Feed" : "Pin Feed",
                            systemImage: isPinned ? "pin.slash" : "pin"
                        )
                    }
                    .disabled(isUpdatingPin || pinnedFeeds.isUpdating)
                }
                ToolbarItem(placement: .secondaryAction) {
                    Button("Open Feed", systemImage: "rectangle.stack") {
                        navigator?(.feed(feedATURI))
                    }
                }
            }
        }
        .overlay(alignment: .bottomTrailing) {
            Button {
                showsComposer = true
            } label: {
                Image(systemName: "square.and.pencil")
                    .font(.system(size: 23, weight: .semibold))
                    .frame(width: 56, height: 56, alignment: .center)
            }
            .foregroundStyle(.white)
            .buttonStyle(.glass(.regular.tint(.accentColor.opacity(0.65))))
            .buttonBorderShape(.circle)
            .tint(.accentColor)
            .padding(20)
            .sensoryFeedback(.selection, trigger: showsComposer)
            .accessibilityLabel("New \(terms.post.rawValue) in \(displayTitle)")
        }
        .sheet(isPresented: $showsComposer) {
            PostComposerView(initialTopic: displayTitle) {
                Task { await timeline?.refresh() }
            }
        }
        .alert("Couldn’t Update Feed", isPresented: Binding(
            get: { pinErrorMessage != nil },
            set: { if !$0 { pinErrorMessage = nil } }
        )) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(pinErrorMessage ?? "")
        }
        .task(id: topic) {
            let model = TimelineModel(
                source: EuroskyTopicsClient.timelineSource(
                    topic: topic,
                    fetchPostsByURIs: services.fetchPostsByURIs
                )
            )
            timeline = model
            async let loadInfo: EuroskyTopicView? = try? await EuroskyTopicsClient.shared.topic(named: topic)
            async let loadTimeline: Void = model.load()
            let (resolvedInfo, _) = await (loadInfo, loadTimeline)
            info = resolvedInfo
        }
    }

    @ViewBuilder
    private func topicContent(timeline: TimelineModel) -> some View {
        if timeline.posts.isEmpty, timeline.isLoading {
            ProgressView("Loading Topic")
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if timeline.posts.isEmpty, timeline.didFail {
            ContentUnavailableView {
                Label("Topic Unavailable", systemImage: "wifi.exclamationmark")
            } description: {
                Text("The Social Wire couldn’t load this topic. Check your connection and try again.")
            } actions: {
                Button("Try Again") {
                    Task { await timeline.retry() }
                }
                .buttonStyle(.borderedProminent)
            }
        } else {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if let info, info.postCount > 0 {
                        topicSummary(info)
                        Divider()
                    }

                    if timeline.posts.isEmpty {
                        ContentUnavailableView(
                            "No \(terms.posts) Yet",
                            systemImage: "number",
                            description: Text("Be the first to share a \(terms.post.rawValue.lowercased()) in \(displayTitle).")
                        )
                        .padding(.top, 32)
                    } else {
                        ForEach(timeline.posts) { post in
                            TimelinePostRow(post: post)
                                .padding(.horizontal)

                            Divider()
                                .padding(.leading, 68)
                        }

                        Color.clear
                            .frame(height: 1)
                            .task(id: "\(timeline.posts.last?.id ?? ""):\(timeline.paginationRevision)") {
                                guard timeline.canLoadMore, let lastPost = timeline.posts.last else { return }
                                await timeline.loadMore(after: lastPost)
                            }

                        if timeline.isLoadingMore {
                            ProgressView()
                                .frame(maxWidth: .infinity)
                                .padding()
                                .accessibilityLabel("Loading More \(terms.posts)")
                        } else if timeline.didFail {
                            Button("Try Loading More") {
                                Task { await timeline.retry() }
                            }
                            .frame(maxWidth: .infinity)
                            .padding()
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.bottom, 88)
            }
            .refreshable {
                async let refreshedInfo: EuroskyTopicView? = try? await EuroskyTopicsClient.shared.topic(named: topic)
                async let refreshedTimeline: Void = timeline.refreshVisibleContent()
                let (updatedInfo, _) = await (refreshedInfo, refreshedTimeline)
                if let updatedInfo { info = updatedInfo }
            }
        }
    }

    private func topicSummary(_ info: EuroskyTopicView) -> some View {
        HStack {
            Text(
                "\(info.postCount.formatted()) \(info.postCount == 1 ? "post" : "posts") · \(info.authorCount.formatted()) \(info.authorCount == 1 ? "person" : "people") in the last 7 days"
            )
            .font(.subheadline)
            .foregroundStyle(.secondary)

            Spacer(minLength: 8)
        }
        .padding(.horizontal)
        .padding(.vertical, 10)
    }

    private func togglePin(feedURI: ATProtoCore.ATURI) async {
        guard !isUpdatingPin else { return }
        isUpdatingPin = true
        defer { isUpdatingPin = false }
        if let index = pinnedFeeds.feeds.firstIndex(where: { $0.uri == feedURI }) {
            await pinnedFeeds.remove(atOffsets: IndexSet(integer: index))
        } else {
            do {
                let updated = pinnedFeeds.feeds + [PinnedFeed(uri: feedURI, name: displayTitle)]
                try await services.pinnedFeedsSource.updatePinnedFeeds(updated)
                await pinnedFeeds.load()
            } catch {
                pinErrorMessage = "The topic feed couldn’t be pinned. Please try again."
            }
        }
    }
}
