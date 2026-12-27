import SwiftUI

/// Podcasts keep their feed in the main area; library controls live in the toolbar.
struct PodcastsRootView: View {
    let library: PodcastLibraryModel
    let usesOverflowNavigation: Bool
    let onOpenSettings: () -> Void
    @State private var destination: PodcastDestination = .feed
    @State private var isAddPresented = false
    @State private var isOPMLPresented = false
    @State private var path = NavigationPath()

    var body: some View {
        NavigationStack(path: $path) {
            PodcastLibraryList(
                library: library,
                destination: destination,
                onAdd: { isAddPresented = true },
                onSelectShow: { path.append(PodcastDestination.show($0)) },
                onSelectEpisode: { path.append($0) }
            )
            .toolbar { podcastToolbar }
            .navigationDestination(for: PodcastDestination.self) { destination in
                PodcastLibraryList(
                    library: library,
                    destination: destination,
                    onAdd: { isAddPresented = true },
                    onSelectShow: { path.append(PodcastDestination.show($0)) },
                    onSelectEpisode: { path.append($0) }
                )
                .toolbar { podcastToolbar }
            }
            .navigationDestination(for: PodcastEpisode.self) { episode in
                PodcastEpisodeDetailView(
                    library: library,
                    episode: episode,
                    show: library.shows[episode.showId],
                    showTitle: showTitle(for: episode)
                )
                .toolbar { podcastToolbar }
            }
        }
        .toolbar { if usesOverflowNavigation { podcastToolbar } }
        .safeAreaInset(edge: .bottom) {
            PodcastNowPlayingBar(player: library.player) {
                if let current = library.player.episode {
                    path.append(current)
                }
            }
        }
        .sheet(isPresented: $isAddPresented) { PodcastAddView(library: library) }
        .sheet(isPresented: $isOPMLPresented) { PodcastOPMLView(library: library) }
        .task { if !library.hasLoaded { await library.load() } }
        .onChange(of: destination) { _, _ in
            path = NavigationPath()
        }
    }

    @ToolbarContentBuilder
    private var podcastToolbar: some ToolbarContent {
        ToolbarItem(placement: .primaryAction) {
            Menu("Podcast Feed", systemImage: "line.3.horizontal.decrease") {
                Picker("Podcast Feed", selection: $destination) {
                    Text("Latest Episodes").tag(PodcastDestination.feed)
                    Text("Up Next").tag(PodcastDestination.upNext)
                    Text("My Clips").tag(PodcastDestination.clips)
                    Text("All Podcasts").tag(PodcastDestination.allPodcasts)
                }
            }
            .labelStyle(.iconOnly)
        }
        ToolbarItem(placement: .primaryAction) {
            Menu("Podcast Actions", systemImage: "ellipsis.circle") {
                Button("Add Podcast", systemImage: "plus") { isAddPresented = true }
                Button("Podcast Settings", systemImage: "slider.horizontal.3") { isOPMLPresented = true }
                Divider()
                Button("App Settings", systemImage: "gearshape", action: onOpenSettings)
            }
            .labelStyle(.iconOnly)
        }
    }

    private func showTitle(for episode: PodcastEpisode) -> String {
        if let subscription = library.subscriptions.first(where: {
            $0.showId == episode.showId || library.episodes[$0.rkey]?.show?.id == episode.showId
        }) {
            return library.title(for: subscription)
        }
        return library.queuedEpisodes.first { $0.episode.id == episode.id }?.showTitle
            ?? library.player.showTitle ?? ""
    }
}
