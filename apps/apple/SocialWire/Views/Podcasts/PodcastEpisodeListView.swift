import SwiftUI

/// Episodes for one show, or the Up Next queue.
struct PodcastEpisodeListView: View {
    let library: PodcastLibraryModel
    let destination: PodcastDestination
    @Binding var selection: PodcastEpisode?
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

    private var rows: [Row] {
        if isQueue { return library.queuedEpisodes.map { Row(episode: $0.episode, showTitle: $0.showTitle) } }
        guard let subscription else { return [] }
        let title = library.title(for: subscription)
        return (library.episodes[subscription.rkey]?.episodes ?? []).map { Row(episode: $0, showTitle: title) }
    }

    private var state: PodcastLibraryModel.ShowEpisodes? {
        subscription.flatMap { library.episodes[$0.rkey] }
    }

    private var title: String {
        subscription.map(library.title(for:)) ?? "Up Next"
    }

    var body: some View {
        list
            .overlay { overlay }
            .navigationTitle(title)
            .toolbar { toolbar }
            .task(id: subscription?.rkey) { await loadIfNeeded() }
            .refreshable { if let subscription { await library.loadEpisodes(for: subscription) } }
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
        List(selection: $selection) {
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
        return PodcastEpisodeRow(episode: row.episode, progress: library.progress[row.episode.id], isPlaying: playing)
            .tag(row.episode)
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
        if let subscription, let state, state.cursor != nil {
            Button(state.isLoading ? "Loading…" : "Load More Episodes") {
                Task { await library.loadEpisodes(for: subscription, more: true) }
            }
            .disabled(state.isLoading)
        }
    }

    @ViewBuilder
    private var overlay: some View {
        if rows.isEmpty {
            if state?.isLoading == true {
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
        } else if isQueue, !rows.isEmpty {
            ToolbarItem(placement: .primaryAction) { EditButton() }
        }
    }

    private func loadIfNeeded() async {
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
