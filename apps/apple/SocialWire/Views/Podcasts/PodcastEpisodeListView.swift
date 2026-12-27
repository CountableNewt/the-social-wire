import SwiftUI

/// Episodes for one show, or the Up Next queue.
struct PodcastEpisodeListView: View {
    let library: PodcastLibraryModel
    let destination: PodcastDestination
    let onSelect: (PodcastEpisode) -> Void
    @State private var confirmUnsubscribe = false
    @State private var removed = 0

    private struct Row: Identifiable {
        let episode: PodcastEpisode
        let showTitle: String
        var id: String { episode.id }
    }

    private var subscription: PodcastSubscription? {
        if case .show(let rkey) = destination { return library.subscriptions.first { $0.rkey == rkey } }
        return nil
    }

    private var isQueue: Bool {
        if case .upNext = destination { return true }
        return false
    }

    private var isFeed: Bool { destination == .feed }

    private var rows: [Row] {
        if isFeed {
            var seen = Set<String>()
            return library.subscriptions.flatMap { subscription in
                (library.episodes[subscription.rkey]?.episodes ?? []).map {
                    Row(episode: $0, showTitle: library.title(for: subscription))
                }
            }
            .filter { seen.insert($0.id).inserted }
            .sorted { $0.episode.publishedAt > $1.episode.publishedAt }
        }
        if isQueue { return library.queuedEpisodes.map { Row(episode: $0.episode, showTitle: $0.showTitle) } }
        guard let subscription else { return [] }
        let title = library.title(for: subscription)
        return (library.episodes[subscription.rkey]?.episodes ?? []).map { Row(episode: $0, showTitle: title) }
    }

    private var state: PodcastLibraryModel.ShowEpisodes? {
        subscription.flatMap { library.episodes[$0.rkey] }
    }

    private var title: String {
        if isFeed { return String(localized: "Podcasts") }
        return subscription.map(library.title(for:)) ?? String(localized: "Up Next")
    }

    var body: some View {
        list
            .overlay { overlay }
            .navigationTitle(title)
            .toolbar { toolbar }
            .task(id: library.subscriptions.map(\.rkey)) { await loadIfNeeded() }
            .refreshable {
                if isFeed {
                    await library.load()
                    await loadFeed(refresh: true)
                } else if let subscription {
                    await library.loadEpisodes(for: subscription)
                }
            }
            .sensoryFeedback(.success, trigger: removed)
            .confirmationDialog("Unsubscribe From \(title)?", isPresented: $confirmUnsubscribe, titleVisibility: .visible) {
                Button("Unsubscribe", role: .destructive) { unsubscribe() }
            } message: {
                Text("Your listening progress is kept.")
            }
    }

    private var moveAction: ((IndexSet, Int) -> Void)? {
        guard isQueue else { return nil }
        return { source, destination in library.moveQueue(from: source, to: destination) }
    }

    private var list: some View {
        List {
            ForEach(rows) { row in
                episodeRow(row)
            }
            .onMove(perform: moveAction)
            loadMoreButton
        }
    }

    private func episodeRow(_ row: Row) -> some View {
        let queued = library.isQueued(row.episode)
        let playing = library.player.episode?.id == row.episode.id && library.player.isPlaying
        return Button {
            onSelect(row.episode)
        } label: {
            HStack {
                VStack(alignment: .leading, spacing: 4) {
                    if isFeed { Text(row.showTitle).font(.caption).foregroundStyle(.secondary) }
                    PodcastEpisodeRow(episode: row.episode, progress: library.progress[row.episode.id], isPlaying: playing)
                }
                Spacer(minLength: 8)
                Image(systemName: "chevron.right")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.tertiary)
                    .accessibilityHidden(true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(.rect)
        }
            .buttonStyle(.plain)
            .swipeActions(edge: .leading) {
                Button(queued ? "Remove From Up Next" : "Add To Up Next", systemImage: queued ? "text.badge.minus" : "text.badge.plus") {
                    toggleQueue(row)
                }
                .tint(.indigo)
            }
            .contextMenu {
                Button("Play", systemImage: "play") { library.play(row.episode, showTitle: row.showTitle) }
            }
    }

    @ViewBuilder
    private var loadMoreButton: some View {
        if isFeed {
            ForEach(library.subscriptions.filter { library.episodes[$0.rkey]?.cursor != nil }) { subscription in
                Button("More From \(library.title(for: subscription))") {
                    Task { await library.loadEpisodes(for: subscription, more: true) }
                }
                .disabled(library.episodes[subscription.rkey]?.isLoading == true)
            }
        } else if let subscription, let state, state.cursor != nil {
            Button(state.isLoading ? "Loading…" : "Load More Episodes") {
                Task { await library.loadEpisodes(for: subscription, more: true) }
            }
            .disabled(state.isLoading)
        }
    }

    @ViewBuilder
    private var overlay: some View {
        if rows.isEmpty {
            if isFeed, library.subscriptions.contains(where: { library.episodes[$0.rkey] == nil || library.episodes[$0.rkey]?.isLoading == true }) {
                ProgressView("Loading Episodes")
            } else if isFeed, let failure = library.subscriptions.compactMap({ library.episodes[$0.rkey]?.error }).first {
                ContentUnavailableView("Episodes Unavailable", systemImage: "exclamationmark.triangle", description: Text(failure))
            } else if isFeed {
                ContentUnavailableView("No Episodes", systemImage: "headphones")
            } else if state?.isLoading == true {
                ProgressView()
            } else if let failure = state?.error {
                ContentUnavailableView("Episodes Unavailable", systemImage: "exclamationmark.triangle", description: Text(failure))
            } else if isQueue {
                ContentUnavailableView("Nothing Up Next", systemImage: "text.badge.plus", description: Text("Swipe right on an episode to add it."))
            }
        }
    }

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        if subscription != nil {
            ToolbarItem(placement: .primaryAction) {
                Menu("Show Actions", systemImage: "ellipsis.circle") {
                    Button("Unsubscribe", systemImage: "minus.circle", role: .destructive) { confirmUnsubscribe = true }
                }
            }
        }
#if os(iOS)
        if isQueue, !rows.isEmpty {
            ToolbarItem(placement: .primaryAction) { EditButton() }
        }
#endif
    }

    private func loadFeed(refresh: Bool = false) async {
        for subscription in library.subscriptions {
            guard !Task.isCancelled else { return }
            if refresh || library.episodes[subscription.rkey] == nil {
                await library.loadEpisodes(for: subscription)
            }
        }
    }

    private func loadIfNeeded() async {
        if isFeed { await loadFeed(); return }
        if let subscription, library.episodes[subscription.rkey] == nil {
            await library.loadEpisodes(for: subscription)
        }
    }

    private func toggleQueue(_ row: Row) {
        if library.isQueued(row.episode) { library.dequeue(row.episode.id) }
        else { library.enqueue(row.episode, showTitle: row.showTitle) }
    }

    private func unsubscribe() {
        guard let subscription else { return }
        Task {
            await library.unsubscribe(subscription)
            removed += 1
        }
    }
}
