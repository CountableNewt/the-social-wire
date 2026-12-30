import SwiftUI

struct MinisDirectoryView: View {
    private struct CategoryOption: Identifiable {
        let id: String
        let label: String
    }

    private static let categories: [CategoryOption] = [
        .init(id: "", label: "All"),
        .init(id: "games", label: "Games"),
        .init(id: "tools", label: "Tools"),
        .init(id: "art", label: "Art"),
        .init(id: "music", label: "Music"),
        .init(id: "social", label: "Social"),
    ]

    let usesOverflowNavigation: Bool
    let onOpenSettings: () -> Void

    @Environment(SocialWireAppModel.self) private var app
    @State private var tiles: [WebTileDirectoryItem] = []
    @State private var nextCursor: String?
    @State private var isLoading = false
    @State private var isLoadingMore = false
    @State private var failed = false
    @State private var searchText = ""
    @State private var submittedQuery = ""
    @State private var selectedCategory = ""
    @State private var refreshID = UUID()
    @State private var refreshFeedback = 0

    private var queryKey: String {
        "\(submittedQuery)|\(selectedCategory)|\(refreshID.uuidString)"
    }

    var body: some View {
        NavigationStack {
            Group {
                if !tiles.isEmpty {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 16) {
                            categoryBar

                            LazyVGrid(columns: [GridItem(.adaptive(minimum: 270, maximum: 500), spacing: 16)], spacing: 16) {
                                ForEach(tiles) { tile in
                                    NavigationLink {
                                        MiniTileDetailView(item: tile)
                                    } label: {
                                        tileCard(tile)
                                    }
                                    .buttonStyle(.plain)
                                    .contextMenu {
                                        Link("Open Externally", destination: tile.fallbackURL)
                                        ShareLink(item: tile.fallbackURL)
                                    }
                                }
                            }

                            if let cursor = nextCursor, !cursor.isEmpty {
                                HStack {
                                    Spacer()
                                    Button {
                                        Task { await loadMore(cursor: cursor) }
                                    } label: {
                                        if isLoadingMore {
                                            ProgressView()
                                        } else {
                                            Text("Load More")
                                        }
                                    }
                                    .buttonStyle(.bordered)
                                    .disabled(isLoadingMore)
                                    Spacer()
                                }
                                .padding(.top, 4)
                            }
                        }
                        .padding()
                    }
                    .refreshable {
                        refreshFeedback += 1
                        await loadInitial()
                    }
                } else if failed {
                    ContentUnavailableView {
                        Label("Minis Unavailable", systemImage: "wifi.exclamationmark")
                    } description: {
                        Text("The Web Tiles directory could not be loaded right now.")
                    } actions: {
                        Button("Retry") { refreshID = UUID() }
                    }
                } else if isLoading {
                    ProgressView("Loading Minis…")
                } else {
                    VStack(spacing: 16) {
                        categoryBar
                            .padding(.horizontal)
                        ContentUnavailableView(
                            "No Minis Found",
                            systemImage: "square.grid.2x2",
                            description: Text("Try another category or search term.")
                        )
                    }
                }
            }
            .navigationTitle("Minis")
            .searchable(text: $searchText, prompt: "Search Web Tiles")
            .onSubmit(of: .search) {
                submittedQuery = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
                if !submittedQuery.isEmpty { selectedCategory = "" }
            }
            .onChange(of: searchText) { _, newValue in
                if newValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !submittedQuery.isEmpty {
                    submittedQuery = ""
                }
            }
            .toolbar { if !usesOverflowNavigation { minisToolbar } }
            .task(id: queryKey) {
                await loadInitial()
            }
            .sensoryFeedback(.impact(weight: .light), trigger: refreshFeedback)
        }
        .toolbar { if usesOverflowNavigation { minisToolbar } }
    }

    private var categoryBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(Self.categories) { option in
                    let active = submittedQuery.isEmpty && selectedCategory == option.id
                    Button(option.label) {
                        submittedQuery = ""
                        searchText = ""
                        selectedCategory = option.id
                    }
                    .buttonStyle(.bordered)
                    .tint(active ? .accentColor : .secondary)
                    .controlSize(.small)
                }
            }
        }
    }

    @ToolbarContentBuilder
    private var minisToolbar: some ToolbarContent {
        ToolbarItemGroup(placement: .primaryAction) {
            Button("Refresh Minis", systemImage: "arrow.clockwise") {
                refreshFeedback += 1
                refreshID = UUID()
            }
            Menu("More Actions", systemImage: "ellipsis.circle") {
                Button("App Settings", systemImage: "gearshape", action: onOpenSettings)
            }
        }
    }

    private func tileCard(_ item: WebTileDirectoryItem) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            if let screenshotURL = item.screenshotURL {
                Color.clear
                    .aspectRatio(16.0 / 9.0, contentMode: .fit)
                    .overlay {
                        AsyncImage(url: screenshotURL) { image in
                            image.resizable().scaledToFill()
                        } placeholder: {
                            Rectangle().fill(.fill.tertiary)
                        }
                    }
                    .clipped()
                    .clipShape(.rect(cornerRadius: 8))
            }

            HStack(alignment: .top, spacing: 10) {
                Group {
                    if let iconURL = item.iconURL {
                        AsyncImage(url: iconURL) { image in
                            image.resizable().scaledToFill()
                        } placeholder: {
                            Image(systemName: "square.grid.2x2")
                                .foregroundStyle(.secondary)
                        }
                    } else {
                        Image(systemName: "square.grid.2x2")
                            .foregroundStyle(.secondary)
                    }
                }
                .frame(width: 36, height: 36)
                .background(.fill.tertiary)
                .clipShape(.rect(cornerRadius: 8))

                VStack(alignment: .leading, spacing: 2) {
                    Text(item.name)
                        .font(.headline)
                        .lineLimit(2)
                    if let handle = item.displayHandle {
                        Text("@\(handle)")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
            }

            if let description = item.description, !description.isEmpty {
                Text(description)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .lineLimit(3)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background {
            RoundedRectangle(cornerRadius: 12)
                .fill(PublicationCardColors.defaultBackground)
        }
        .overlay {
            RoundedRectangle(cornerRadius: 12).stroke(.separator, lineWidth: 0.5)
        }
    }

    private func loadInitial() async {
        guard let viewer = app.viewerDID else { return }
        isLoading = tiles.isEmpty
        failed = false
        defer { isLoading = false }
        do {
            let page = try await app.gateway.listWebTiles(
                query: submittedQuery.isEmpty ? nil : submittedQuery,
                category: selectedCategory.isEmpty ? nil : selectedCategory,
                cursor: nil,
                limit: 24,
                expectedViewer: viewer
            )
            tiles = page.tiles
            nextCursor = page.cursor
        } catch {
            if tiles.isEmpty { failed = true }
        }
    }

    private func loadMore(cursor: String) async {
        guard !isLoadingMore, let viewer = app.viewerDID else { return }
        isLoadingMore = true
        defer { isLoadingMore = false }
        do {
            let page = try await app.gateway.listWebTiles(
                query: submittedQuery.isEmpty ? nil : submittedQuery,
                category: selectedCategory.isEmpty ? nil : selectedCategory,
                cursor: cursor,
                limit: 24,
                expectedViewer: viewer
            )
            let existing = Set(tiles.map(\.uri))
            tiles.append(contentsOf: page.tiles.filter { !existing.contains($0.uri) })
            nextCursor = page.cursor
        } catch {
            return
        }
    }
}

private struct MiniTileDetailView: View {
    let item: WebTileDirectoryItem
    @Environment(SocialWireAppModel.self) private var app
    @State private var metadata: WebTileSocialMetadata?
    @State private var failed = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if let metadata, let social = app.currentSocialEnvironment() {
                    WebTileEmbedView(
                        metadata: metadata,
                        destination: item.fallbackURL,
                        fallbackThumbnailURL: item.screenshotURL
                    )
                    .environment(social.services)
                } else if failed {
                    ContentUnavailableView {
                        Label("Mini Unavailable", systemImage: "exclamationmark.triangle")
                    } description: {
                        Text("This Web Tile could not be verified right now.")
                    } actions: {
                        Link("Open Externally", destination: item.fallbackURL)
                            .buttonStyle(.bordered)
                    }
                } else {
                    ProgressView("Loading Mini…")
                        .frame(maxWidth: .infinity, minHeight: 160)
                }
            }
            .padding()
        }
        .navigationTitle(item.name)
        .task(id: item.uri) {
            guard let viewer = app.viewerDID else { return }
            failed = false
            do {
                metadata = try await app.gateway.webTile(reference: item.reference, expectedViewer: viewer)
                if metadata == nil { failed = true }
            } catch {
                failed = true
            }
        }
    }
}
