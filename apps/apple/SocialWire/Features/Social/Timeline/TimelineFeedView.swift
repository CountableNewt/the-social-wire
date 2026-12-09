import Feeds
import SwiftUI

struct TimelineFeedView: View {
    @Environment(SocialWireAppModel.self) private var appModel
    @Environment(AppServices.self) private var services
    let timeline: TimelineModel
    let pinnedFeeds: PinnedFeedsModel
    @State private var initialVisiblePostID: String?
    @State private var refreshExtrasTask: Task<Void, Never>?
    @State private var isReauthorizing = false

    init(timeline: TimelineModel, pinnedFeeds: PinnedFeedsModel) {
        self.timeline = timeline
        self.pinnedFeeds = pinnedFeeds
        _initialVisiblePostID = State(initialValue: timeline.visiblePostID)
    }

    private func recoveryButton(title: LocalizedStringKey) -> some View {
        Button(timeline.requiresAuthorization ? "Sign In Again" : title) {
            Task {
                if timeline.requiresAuthorization {
                    isReauthorizing = true
                    defer { isReauthorizing = false }
                    guard await appModel.reauthorizeSocialSession() else { return }
                }
                await timeline.retry()
            }
        }
        .disabled(isReauthorizing)
        .sensoryFeedback(.selection, trigger: isReauthorizing)
    }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if (timeline.posts.isEmpty && timeline.isLoading)
                        || (services.moderation.snapshot == nil && services.moderation.errorMessage == nil) {
                        ProgressView("Loading Timeline")
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 40)
                    } else if timeline.posts.isEmpty, timeline.didFail {
                        ContentUnavailableView {
                            Label(timeline.requiresAuthorization ? "Feed Access Required" : "Timeline Unavailable",
                                  systemImage: timeline.requiresAuthorization ? "person.crop.circle.badge.exclamationmark" : "wifi.exclamationmark")
                        } description: {
                            Text(timeline.requiresAuthorization
                                 ? "The Social Wire needs additional permission to load this feed. Sign in again to update access."
                                 : "The Social Wire couldn’t load this feed. Check your connection and try again.")
                        } actions: {
                            recoveryButton(title: "Try Again")
                            .buttonStyle(.borderedProminent)
                        }
                    } else if timeline.posts.isEmpty {
                        // Loaded with no posts, or a load was interrupted; either way offer a refresh
                        // instead of an empty screen.
                        ContentUnavailableView {
                            Label("No Posts Yet", systemImage: "text.bubble")
                        } description: {
                            Text("New posts in this feed will appear here.")
                        } actions: {
                            Button("Refresh") { Task { await timeline.refresh() } }
                                .buttonStyle(.bordered)
                        }
                        .padding(.vertical, 40)
                    } else {
                        ForEach(timeline.threadGroups) { group in
                            ForEach(group.posts.enumerated(), id: \.element.id) { index, post in
                                VStack(spacing: 0) {
                                    TimelineThreadGroupView(group: group, index: index)
                                        .padding(.horizontal)
                                    if index == group.posts.count - 1 { Divider() }
                                }
                                .id(post.id)
                            }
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
                                .accessibilityLabel("Loading More Posts")
                        } else if timeline.didFail {
                            recoveryButton(title: "Try Loading More")
                            .frame(maxWidth: .infinity)
                            .padding()
                        }
                    }
                }
                .scrollTargetLayout()
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollPosition(id: Binding(
                get: { timeline.visiblePostID },
                set: { if let id = $0 { timeline.visiblePostID = id } }
            ))
            .videoPlaybackViewport()
            .refreshable {
                let previousRefresh = refreshExtrasTask
                previousRefresh?.cancel()
                refreshExtrasTask = Task {
                    await previousRefresh?.value
                    guard !Task.isCancelled else { return }
                    await pinnedFeeds.load()
                }
                await timeline.refreshVisibleContent()
            }
            .task {
                // A recreated lazy scroll view initially reports no target. Restore the
                // saved row explicitly before starting any new network work.
                if let id = initialVisiblePostID, timeline.posts.contains(where: { $0.id == id }) {
                    proxy.scrollTo(id, anchor: .top)
                }
                initialVisiblePostID = nil
                await timeline.load()
            }
            .task { await services.moderation.load(services: services) }
            .onDisappear { refreshExtrasTask?.cancel() }
        }
    }
}
