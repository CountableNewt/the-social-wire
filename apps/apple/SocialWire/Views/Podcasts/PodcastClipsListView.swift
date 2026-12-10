import SwiftUI

/// Clips the viewer published, read from their own repository.
struct PodcastClipsListView: View {
    let library: PodcastLibraryModel
    @State private var clips: [PodcastPublishedClip] = []
    @State private var error: String?
    @State private var isLoading = true
    @State private var pendingDelete: PodcastPublishedClip?
    @State private var deleted = 0

    var body: some View {
        List {
            if let error { Text(error).foregroundStyle(.secondary) }
            ForEach(clips) { clip in
                VStack(alignment: .leading, spacing: 4) {
                    if let url = PodcastClipPublisher.shareURL(did: library.viewer, rkey: clip.rkey) {
                        ShareLink(item: url) { Text(clip.title).font(.subheadline.weight(.semibold)) }
                    }
                    Text([clip.showTitle, clip.episodeTitle].filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                .swipeActions {
                    Button("Delete", systemImage: "trash", role: .destructive) { pendingDelete = clip }
                }
            }
        }
        .overlay {
            if isLoading { ProgressView() }
            else if clips.isEmpty, error == nil {
                ContentUnavailableView("No Clips", systemImage: "scissors", description: Text("Clips you publish appear here."))
            }
        }
        .navigationTitle("My Clips")
        .task { await load() }
        .refreshable { await load() }
        .sensoryFeedback(.success, trigger: deleted)
        .confirmationDialog("Delete This Clip?", isPresented: Binding(get: { pendingDelete != nil }, set: { if !$0 { pendingDelete = nil } }),
                            titleVisibility: .visible, presenting: pendingDelete) { clip in
            Button("Delete Clip", role: .destructive) {
                Task {
                    do { try await library.deleteClip(clip); clips.removeAll { $0.id == clip.id }; deleted += 1 }
                    catch { self.error = error.localizedDescription }
                }
            }
        } message: { _ in Text("The clip and its share page are removed from your account.") }
    }

    private func load() async {
        defer { isLoading = false }
        do { clips = try await library.publishedClips(); error = nil }
        catch { self.error = error.localizedDescription }
    }
}
