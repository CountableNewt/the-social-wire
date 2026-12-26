import SwiftUI
import UniformTypeIdentifiers

struct PodcastOPMLView: View {
    let library: PodcastLibraryModel
    @Environment(\.dismiss) private var dismiss
    @State private var review: PodcastOPML.Review?
    @State private var selected: Set<String> = []
    @State private var importAsPrivate = false
    @State private var includePrivate = false
    @State private var importingFile = false
    @State private var exportingFile = false
    @State private var export: PodcastOPMLExport?
    @State private var busy = false
    @State private var completed = 0
    @State private var total = 0
    @State private var status: String?
    @State private var failure: String?
    @State private var successFeedback = 0

    private var exportFeeds: [PodcastOPMLFeed] { PodcastOPML.exportFeeds(library.subscriptions) }
    private var exportCount: Int { exportFeeds.filter { includePrivate || !$0.isPrivate }.count }
    private var available: [PodcastOPMLFeed] {
        let existing = Set(library.subscriptions.compactMap { PodcastOPML.normalizedURL($0.feedUrl) })
        return review?.feeds.filter { !existing.contains($0.url) } ?? []
    }

    var body: some View {
        NavigationStack {
            Form {
                PodcastPlaybackSettingsSection(library: library)
                Section {
                    Button("Import OPML", systemImage: "square.and.arrow.down") { importingFile = true }
                    Button("Export OPML (\(exportCount))", systemImage: "square.and.arrow.up") {
                        export = PodcastOPMLExport(data: PodcastOPML.xml(exportFeeds, includePrivate: includePrivate))
                        includePrivate = false
                        exportingFile = true
                    }
                    .disabled(exportCount == 0)
                    if exportFeeds.contains(where: \.isPrivate) {
                        Toggle("Include Private Feeds", isOn: $includePrivate)
                        Text("Anyone with the exported file may be able to access these feeds.")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                } footer: {
                    Text("Move RSS subscriptions between podcast apps with OPML. Playback history and shows without RSS feeds stay in your library.")
                }

                if let review {
                    Section("Review Podcast Import") {
                        Text("\(available.count) New · \(review.feeds.count - available.count) Already Subscribed")
                        Text("\(review.duplicates) Duplicates · \(review.unsupported) Unsupported")
                            .foregroundStyle(.secondary)
                        Toggle("Import All Selected Feeds as Private", isOn: $importAsPrivate)
                        Text("Private feeds start unchecked. Mark the import private if it contains personal links that should stay out of the shared catalog.")
                            .font(.caption).foregroundStyle(.secondary)
                        ForEach(available) { feed in
                            Toggle(isOn: Binding(
                                get: { selected.contains(feed.url) },
                                set: { checked in
                                    if checked { selected.insert(feed.url) } else { selected.remove(feed.url) }
                                }
                            )) {
                                VStack(alignment: .leading) {
                                    Text(feed.title)
                                    if feed.isPrivate { Label("Private Feed", systemImage: "lock").font(.caption) }
                                }
                            }
                        }
                        Button("Import Selected Podcasts") { Task { await importSelected() } }
                            .disabled(selected.isEmpty)
                    }
                }
                if busy {
                    Section {
                        ProgressView(value: Double(completed), total: Double(max(total, 1)))
                        Text("\(completed) of \(total)")
                    }
                }
                if let status { Text(status) }
                if let failure { Text(failure).foregroundStyle(.red) }
            }
            .disabled(busy || !library.hasLoaded || library.isLoading)
            .navigationTitle("Podcast Subscriptions")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }.disabled(busy)
                }
            }
            .interactiveDismissDisabled(busy)
            .fileImporter(isPresented: $importingFile, allowedContentTypes: [.xml, .data]) { result in
                preview(result)
            }
            .fileExporter(isPresented: $exportingFile, item: export, contentTypes: [.xml], defaultFilename: "podcasts.opml") { result in
                export = nil
                switch result {
                case .success: successFeedback += 1
                case .failure(let error): failure = error.localizedDescription
                }
            } onCancellation: {
                export = nil
            }
            .sensoryFeedback(.success, trigger: successFeedback)
            .task { if !library.hasLoaded { await library.load() } }
        }
        .id(library.viewer)
    }

    private func preview(_ result: Result<URL, Error>) {
        do {
            try library.requireCurrentViewer()
            let url = try result.get()
            let access = url.startAccessingSecurityScopedResource()
            defer { if access { url.stopAccessingSecurityScopedResource() } }
            let file = try FileHandle(forReadingFrom: url)
            defer { try? file.close() }
            let data = try file.read(upToCount: PodcastOPML.maximumBytes + 1) ?? Data()
            let parsed = try PodcastOPML.parse(data)
            review = parsed
            selected = Set(parsed.feeds.filter { !$0.isPrivate }.map(\.url))
            importAsPrivate = false
            failure = nil
            status = nil
        } catch {
            failure = error.localizedDescription
        }
    }

    private func importSelected() async {
        guard !busy else { return }
        let feeds = available.filter { selected.contains($0.url) }
        guard !feeds.isEmpty else { return }
        busy = true
        failure = nil
        status = nil
        completed = 0
        total = feeds.count
        var imported = 0
        var failed = Set<String>()
        defer { busy = false }
        do {
            try library.requireCurrentViewer()
            for (index, feed) in feeds.enumerated() {
                try Task.checkCancellation()
                try library.requireCurrentViewer()
                do {
                    try await library.subscribe(feed.url, asPrivate: importAsPrivate || feed.isPrivate, refresh: false)
                    imported += 1
                } catch {
                    try library.requireCurrentViewer()
                    failed.insert(feed.url)
                    if let error = error as? PodcastCatalogError, error.statusCode == 429 {
                        failed.formUnion(feeds.dropFirst(index + 1).map(\.url))
                        failure = String(localized: "Import paused. Try the remaining feeds again later.")
                        break
                    }
                }
                completed = index + 1
            }
            selected = failed
            status = String(localized: "Imported \(imported) Podcasts.")
            if !failed.isEmpty, failure == nil {
                failure = String(localized: "Some feeds could not be imported. They remain selected for retry.")
            }
            if failed.isEmpty { review = nil }
            if imported > 0 { successFeedback += 1 }
            await library.load()
        } catch {
            failure = String(localized: "Import stopped. Already saved podcasts will be skipped when you retry.")
        }
    }
}
