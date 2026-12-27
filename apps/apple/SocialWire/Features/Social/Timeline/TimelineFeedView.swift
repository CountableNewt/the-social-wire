import Feeds
import SwiftUI

struct TimelineFeedView: View {
    @Environment(\.socialTerms) private var terms
    @Environment(SocialWireAppModel.self) private var appModel
    @Environment(AppServices.self) private var services
    let timeline: TimelineModel
    let source: HomeTimelineSource
    let mixSavedFeeds: Bool
    let pinnedFeeds: PinnedFeedsModel
    @State private var initialVisiblePostID: String?
    @State private var refreshExtrasTask: Task<Void, Never>?
    @State private var isReauthorizing = false

    init(feed: HomeFeedsModel.FeedTimeline, mixSavedFeeds: Bool, pinnedFeeds: PinnedFeedsModel) {
        timeline = feed.model
        source = feed.source
        self.mixSavedFeeds = mixSavedFeeds
        self.pinnedFeeds = pinnedFeeds
        _initialVisiblePostID = State(initialValue: feed.model.visiblePostID)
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

    private var groups: [TimelineThreadGroup] {
        if mixSavedFeeds, let mixed = source.mix.groups { return mixed }
        return timeline.threadGroups
    }

    private func reposters(for post: TimelinePost) -> [TimelineAuthor] {
        var authors = source.reposters[post.uri] ?? []
        if mixSavedFeeds, let extras = source.mix.reposters[post.uri] {
            let known = Set(authors.map(\.did))
            authors += extras.filter { !known.contains($0.did) }
        }
        return authors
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
                            Label("No \(terms.posts) Yet", systemImage: "text.bubble")
                        } description: {
                            Text("New \(terms.posts.lowercased()) in this feed will appear here.")
                        } actions: {
                            Button("Refresh") { Task { await timeline.refresh() } }
                                .buttonStyle(.bordered)
                        }
                        .padding(.vertical, 40)
                    } else {
                        ForEach(groups) { group in
                            ForEach(group.posts.enumerated(), id: \.element.id) { index, post in
                                VStack(spacing: 0) {
                                    TimelineThreadGroupView(
                                        group: group, index: index,
                                        sourceFeed: mixSavedFeeds ? source.mix.sources[post.uri] : nil,
                                        reposters: reposters(for: post)
                                    )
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
                                .accessibilityLabel("Loading More \(terms.posts)")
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
                if let id = initialVisiblePostID, groups.contains(where: { $0.posts.contains { $0.id == id } }) {
                    proxy.scrollTo(id, anchor: .top)
                }
                initialVisiblePostID = nil
                await timeline.load()
            }
            .task(id: "\(mixSavedFeeds):\(source.generation):\(timeline.paginationRevision)") {
                guard mixSavedFeeds else {
                    source.mix.reset()
                    return
                }
                await source.mix.load(
                    for: timeline, pages: source.pageCount, services: services, pinned: pinnedFeeds.feeds
                )
            }
            .task(id: timeline.posts) {
                await prefetchEmbeds(in: timeline.posts)
            }
            .task { await services.moderation.load(services: services) }
            .onDisappear { refreshExtrasTask?.cancel() }
        }
    }

    private func prefetchEmbeds(in posts: [TimelinePost]) async {
        var seen = Set<URL>()
        let embeds = posts.flatMap { [$0.externalEmbed, $0.quote?.externalEmbed].compactMap { $0 } }
            .filter { seen.insert($0.uri).inserted }
        let resolveEmbed = services.resolveExternalEmbed
        let resolveArticle = services.resolveStandardSiteArticle

        await withTaskGroup(of: Void.self) { group in
            var iterator = embeds.makeIterator()
            for _ in 0..<6 {
                guard let embed = iterator.next() else { break }
                group.addTask {
                    await Self.prefetch(embed, resolveEmbed: resolveEmbed, resolveArticle: resolveArticle)
                }
            }
            while await group.next() != nil {
                guard !Task.isCancelled, let embed = iterator.next() else { continue }
                group.addTask {
                    await Self.prefetch(embed, resolveEmbed: resolveEmbed, resolveArticle: resolveArticle)
                }
            }
        }
    }

    private static func prefetch(
        _ embed: TimelineExternalEmbed,
        resolveEmbed: @escaping AppServices.ExternalEmbedResolver,
        resolveArticle: @escaping @Sendable (URL) async -> StandardSiteSocialEmbed?
    ) async {
        async let metadata: Void = { _ = await resolveEmbed(embed) }()
        async let repository: Void = { _ = await TangledRepositoryCache.shared.metadata(for: embed.uri) }()
        async let forge: Void = { _ = await ForgeDetailCache.shared.metadata(for: embed.uri) }()
        if embed.animatedGIFURL == nil, ExternalMediaURL.youtubePlayer(embed.uri) == nil,
           ExternalMediaURL.streamplacePlaylist(embed.uri) == nil,
           TangledStringMetadataCache.reference(embed.uri) == nil,
           TangledRepositoryCache.reference(embed.uri) == nil,
           ForgeDetailCache.reference(embed.uri) == nil,
           embed.uri.host?.lowercased() != "atmo.rsvp" {
            _ = await resolveArticle(embed.uri)
        }
        _ = await (metadata, repository, forge)
    }
}
