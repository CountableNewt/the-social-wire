import SwiftUI

/// Podcasts tab: shows | episodes | episode on regular width, a stack on iPhone.
struct PodcastsRootView: View {
    let library: PodcastLibraryModel
    @Binding var isProfilePresented: Bool
    @State private var destination: PodcastDestination?
    @State private var episode: PodcastEpisode?
    @State private var isAddPresented = false
    @State private var visibility = NavigationSplitViewVisibility.all

    var body: some View {
        NavigationSplitView(columnVisibility: $visibility) {
            List(selection: $destination) {
                Section {
                    Label("Up Next", systemImage: "text.line.first.and.arrowtriangle.forward")
                        .badge(library.settings.queue.count)
                        .tag(PodcastDestination.upNext)
                    Label("My Clips", systemImage: "scissors").tag(PodcastDestination.clips)
                }
                Section("Shows") {
                    ForEach(library.subscriptions) { subscription in
                        HStack(spacing: 12) {
                            PodcastArtworkView(url: library.artwork(for: subscription), size: 40)
                            Text(library.title(for: subscription)).lineLimit(2)
                            Spacer(minLength: 0)
                            if subscription.isPrivate {
                                Image(systemName: "lock.fill").foregroundStyle(.secondary).accessibilityLabel("Private")
                            }
                        }
                        .tag(PodcastDestination.show(subscription.rkey))
                    }
                }
            }
            .overlay {
                if !library.hasLoaded { ProgressView() }
                else if let message = library.errorMessage, library.subscriptions.isEmpty {
                    ContentUnavailableView {
                        Label("Podcasts Unavailable", systemImage: "headphones")
                    } description: { Text(message) } actions: {
                        Button("Retry") { Task { await library.load() } }
                    }
                } else if library.subscriptions.isEmpty {
                    ContentUnavailableView {
                        Label("No Podcasts", systemImage: "headphones")
                    } description: { Text("Add a podcast to start listening.") } actions: {
                        Button("Add Podcast") { isAddPresented = true }
                    }
                }
            }
            .navigationTitle("Podcasts")
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button("Add Podcast", systemImage: "plus") { isAddPresented = true }
                }
                ToolbarItem(placement: .topBarLeading) {
                    Button("Profile", systemImage: "person.crop.circle") { isProfilePresented = true }
                }
            }
            .refreshable { await library.load() }
        } content: {
            switch destination {
            case .clips:
                PodcastClipsListView(library: library)
            case .some(let destination):
                PodcastEpisodeListView(library: library, destination: destination, selection: $episode)
            case nil:
                ContentUnavailableView("Select A Show", systemImage: "headphones")
            }
        } detail: {
            NavigationStack {
                if let episode {
                    PodcastEpisodeDetailView(library: library, episode: episode, show: library.shows[episode.showId],
                        showTitle: showTitle(for: episode))
                        .id(episode.id)
                } else {
                    ContentUnavailableView("Select An Episode", systemImage: "waveform")
                }
            }
        }
        .safeAreaInset(edge: .bottom) {
            PodcastNowPlayingBar(player: library.player) {
                if let current = library.player.episode { episode = current }
            }
        }
        .sheet(isPresented: $isAddPresented) { PodcastAddView(library: library) }
        .task { if !library.hasLoaded { await library.load() } }
        .onChange(of: destination) { _, _ in episode = nil }
    }

    private func showTitle(for episode: PodcastEpisode) -> String {
        if let subscription = library.subscriptions.first(where: { $0.showId == episode.showId || library.episodes[$0.rkey]?.show?.id == episode.showId }) {
            return library.title(for: subscription)
        }
        return library.queuedEpisodes.first { $0.episode.id == episode.id }?.showTitle ?? library.player.showTitle ?? ""
    }
}
