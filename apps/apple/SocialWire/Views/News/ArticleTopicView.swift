#if canImport(Feeds)
import SwiftUI

struct ArticleTopicView: View {
    let topic: ArticleTopic
    let environment: SocialEnvironment
    @AppStorage private var provider: ArticleTopic.Provider
    @State private var pendingProvider: ArticleTopic.Provider?

    init(topic: ArticleTopic, environment: SocialEnvironment) {
        self.topic = topic
        self.environment = environment
        _provider = AppStorage(wrappedValue: .bluesky, "news.topic-provider." + environment.viewerDID)
    }

    var body: some View {
        TopicStories(topic: topic, environment: environment, provider: provider)
            .id(provider)
            .toolbar {
                Menu {
                    ForEach(ArticleTopic.Provider.allCases, id: \.self) { choice in
                        Button {
                            if choice != provider { pendingProvider = choice }
                        } label: {
                            if provider == choice { Label(choice.rawValue, systemImage: "checkmark") }
                            else { Text(choice.rawValue) }
                        }
                    }
                } label: {
                    Label(provider.rawValue, systemImage: "network")
                }
                .accessibilityLabel("Topic AppView: \(provider.rawValue)")
            }
            .alert("Change Topic AppView?", isPresented: Binding(
                get: { pendingProvider != nil },
                set: { if !$0 { pendingProvider = nil } }
            ), presenting: pendingProvider) { choice in
                Button("Use \(choice.rawValue)") { provider = choice }
                Button("Cancel", role: .cancel) {}
            } message: { choice in
                Text("Your PDS will share your account identity and topic requests with \(choice.rawValue) for all four news topics. Your Social tab will stay unchanged.")
            }
    }
}

private struct TopicStories: View {
    let topic: ArticleTopic
    let environment: SocialEnvironment
    let provider: ArticleTopic.Provider
    @Environment(SocialWireAppModel.self) private var app
    private var services: AppServices { environment.services }

    @State private var stories: [ArticleTopic.Story] = []
    @State private var keyword = ""
    @State private var loading = false
    @State private var failed = false
    @State private var loadedRevision: UUID?

    private var results: [ArticleTopic.Story] {
        guard loadedRevision == services.moderation.revision else { return [] }
        let term = keyword.trimmingCharacters(in: .whitespacesAndNewlines)
        return term.isEmpty ? stories : stories.filter { $0.matches(term) }
    }

    var body: some View {
        let matches = results
        List(matches) { story in
            Link(destination: story.url) {
                VStack(alignment: .leading, spacing: 5) {
                    Text(story.url.host ?? "").font(.caption).foregroundStyle(.secondary)
                    Text(story.title).font(.headline)
                    if !story.summary.isEmpty {
                        Text(story.summary).lineLimit(3).foregroundStyle(.secondary)
                    }
                    Text(story.sharers.values.sorted().prefix(3).map { "@" + $0 }.joined(separator: ", "))
                        .font(.caption).foregroundStyle(.secondary)
                }
                .padding(.vertical, 6)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
        .overlay {
            if matches.isEmpty {
                if loading {
                    ProgressView()
                } else if failed {
                    ContentUnavailableView("Unable to Load Articles", systemImage: "wifi.exclamationmark",
                        description: Text("Check your permissions and try refreshing \(provider.rawValue)."))
                } else if !keyword.isEmpty {
                    ContentUnavailableView.search(text: keyword)
                } else {
                    ContentUnavailableView("No Recent Articles", systemImage: topic.symbol)
                }
            }
        }
        .searchable(text: $keyword, prompt: "Filter Articles")
        .refreshable { await refresh() }
        .toolbar {
            if let key = topic.picksKey(viewer: environment.viewerDID) {
                SavedTopicFilters(key: key, keyword: $keyword)
            }
            Button("Refresh", systemImage: "arrow.clockwise") { Task { await refresh() } }
                .disabled(loading)
        }
        .task(id: services.moderation.revision) {
            if loadedRevision != services.moderation.revision { await refresh() }
        }
    }

    private func refresh() async {
        let revision = services.moderation.revision
        loading = true
        failed = false
        defer { if revision == services.moderation.revision { loading = false } }
        do {
            let method = topic.generator == nil ? "app.bsky.feed.getTimeline" : "app.bsky.feed.getFeed"
            try app.authService.requireScopes([provider.scope(method), provider.scope("app.bsky.labeler.getServices")])
            let labelers = try await services.activeLabelerDIDs()
            let preferences = try await services.preferencesRequest()
            let page = try await provider.load(topic: topic, preferences: preferences, labelers: labelers) {
                [xrpc = app.xrpc, did = environment.viewerDID] proxy, method, query in
                try await xrpc.socialServiceGetData(method: method, service: proxy, query: query,
                                                    labelers: labelers, expectedViewer: did)
            }
            guard !Task.isCancelled, revision == services.moderation.revision else { return }
            loadedRevision = revision
            stories = page
        } catch {
            guard !Task.isCancelled, revision == services.moderation.revision else { return }
            failed = true
            stories = []
        }
    }
}

/// Filter choices remain on this device. Picking a keyword never sends a search to another service.
private struct SavedTopicFilters: View {
    @AppStorage private var saved: Data
    @Binding var keyword: String

    init(key: String, keyword: Binding<String>) {
        _saved = AppStorage(wrappedValue: Data(), key)
        _keyword = keyword
    }

    var body: some View {
        let picks = (try? JSONDecoder().decode([String].self, from: saved)) ?? []
        let term = keyword.trimmingCharacters(in: .whitespacesAndNewlines)
        Menu {
            if !term.isEmpty {
                Button("Show All Articles") { keyword = "" }
                if picks.contains(term) {
                    Button("Remove Filter", systemImage: "bookmark.slash") { update(picks.filter { $0 != term }) }
                } else {
                    Button("Save Filter", systemImage: "bookmark") { update(picks + [term]) }
                }
            } else if picks.isEmpty {
                Text("Search for a Team or Ticker, Then Save the Filter")
            }
            ForEach(picks, id: \.self) { pick in
                Button { keyword = pick } label: {
                    if term == pick { Label(pick, systemImage: "checkmark") }
                    else { Text(pick) }
                }
            }
        } label: {
            Label("Saved Filters", systemImage: "bookmark")
        }
    }

    private func update(_ picks: [String]) {
        if let data = try? JSONEncoder().encode(picks) { saved = data }
    }
}
#endif
