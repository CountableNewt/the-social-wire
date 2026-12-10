import SwiftUI

/// Finds a podcast by name, or adds one from a feed URL, AT-URI or handle.
struct PodcastAddView: View {
    let library: PodcastLibraryModel
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var url = ""
    @State private var results: [PodcastDirectoryCandidate] = []
    @State private var isWorking = false
    @State private var error: String?
    @State private var privateFeed: String?
    @State private var added = 0

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Podcast Name Or Topic", text: $query)
                        .submitLabel(.search)
                        .onSubmit { Task { await search() } }
                } header: { Text("Search") }
                if !results.isEmpty {
                    Section("Results") {
                        ForEach(results) { candidate in
                            Button { Task { await add(candidate.feedUrl) } } label: {
                                HStack(spacing: 12) {
                                    PodcastArtworkView(url: candidate.artworkUrl, size: 44)
                                    VStack(alignment: .leading) {
                                        Text(candidate.title).font(.subheadline.weight(.semibold))
                                        if let description = candidate.description { Text(description).font(.caption).foregroundStyle(.secondary).lineLimit(2) }
                                    }
                                }
                                .contentShape(.rect)
                            }
                            .buttonStyle(.plain)
                            .disabled(isWorking)
                        }
                    }
                }
                Section {
                    TextField("https://example.com/feed.xml", text: $url)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.URL)
                    Button("Add") { Task { await add(url.trimmingCharacters(in: .whitespacesAndNewlines)) } }
                        .disabled(url.trimmingCharacters(in: .whitespaces).isEmpty || isWorking)
                } header: { Text("Feed URL, AT-URI Or Handle") } footer: {
                    Text("Subscriptions are saved privately in your personal Space. Episodes play straight from each publisher.")
                }
                if isWorking { ProgressView() }
                if let error { Text(error).foregroundStyle(.red) }
            }
            .navigationTitle("Add Podcast")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            .sensoryFeedback(.success, trigger: added)
            .alert("Add As A Private Podcast?", isPresented: Binding(get: { privateFeed != nil }, set: { if !$0 { privateFeed = nil } })) {
                Button("Cancel", role: .cancel) { privateFeed = nil }
                Button("Add Private Podcast") { if let feed = privateFeed { Task { await add(feed, asPrivate: true) } } }
            } message: {
                Text("This feed looks private, such as a supporter feed. It is saved only in your personal Space and read on demand, never stored by Social Wire.")
            }
        }
    }

    private func search() async {
        guard query.trimmingCharacters(in: .whitespaces).count >= 2 else { return }
        isWorking = true
        defer { isWorking = false }
        do { results = try await library.search(query.trimmingCharacters(in: .whitespaces)); error = results.isEmpty ? "No Podcasts Found." : nil }
        catch { self.error = error.localizedDescription }
    }

    private func add(_ target: String, asPrivate: Bool = false) async {
        guard !target.isEmpty else { return }
        isWorking = true
        defer { isWorking = false }
        do {
            try await library.subscribe(target, asPrivate: asPrivate)
            added += 1
            dismiss()
        } catch let failure as PodcastPrivateFeedError {
            _ = failure
            privateFeed = target
        } catch {
            self.error = error.localizedDescription
        }
    }
}
