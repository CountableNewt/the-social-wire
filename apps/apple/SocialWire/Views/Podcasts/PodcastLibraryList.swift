import SwiftUI

/// The active podcast feed occupies the full content area.
struct PodcastLibraryList: View {
    let library: PodcastLibraryModel
    let destination: PodcastDestination
    let onAdd: () -> Void
    let onSelectShow: (String) -> Void
    let onSelectEpisode: (PodcastEpisode) -> Void

    var body: some View {
        Group {
            if destination == .allPodcasts {
                PodcastSubscriptionsGridView(library: library, onAdd: onAdd, onSelect: onSelectShow)
            } else if library.subscriptions.isEmpty, destination != .clips, destination != .upNext {
                PodcastLibraryStatusView(library: library, onAdd: onAdd)
                    .navigationTitle("Podcasts")
            } else if destination == .clips {
                PodcastClipsListView(library: library)
            } else {
                PodcastEpisodeListView(library: library, destination: destination, onSelect: onSelectEpisode)
                    .id(destination)
            }
        }
    }
}
