import SwiftUI

struct PodcastSubscriptionsGridView: View {
    let library: PodcastLibraryModel
    let onAdd: () -> Void
    let onSelect: (String) -> Void

    var body: some View {
        Group {
            if library.subscriptions.isEmpty {
                PodcastLibraryStatusView(library: library, onAdd: onAdd)
            } else {
                ScrollView {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 160, maximum: 220), alignment: .top)], spacing: 24) {
                        ForEach(library.subscriptions) { subscription in
                            Button {
                                onSelect(subscription.rkey)
                            } label: {
                                VStack(spacing: 10) {
                                    PodcastArtworkView(url: library.artwork(for: subscription), size: 140)
                                    Text(library.title(for: subscription))
                                        .font(.headline)
                                        .multilineTextAlignment(.center)
                                    if subscription.isPrivate {
                                        Label("Private", systemImage: "lock.fill")
                                            .font(.caption)
                                            .foregroundStyle(.secondary)
                                    }
                                }
                                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                                .contentShape(.rect)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding()
                }
                .refreshable { await library.load() }
            }
        }
        .navigationTitle("All Podcasts")
    }
}
