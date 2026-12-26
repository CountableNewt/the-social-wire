import SwiftUI

struct MacStreamsView: View {
    let usesOverflowNavigation: Bool
    let onOpenSettings: () -> Void
    @Environment(SocialWireAppModel.self) private var app
    @State private var channels: [MacStreamChannel]?
    @State private var failed = false
    @State private var refreshID = UUID()

    var body: some View {
        NavigationStack {
            Group {
                if let channels, !channels.isEmpty {
                    ScrollView {
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 270, maximum: 500), spacing: 20)], spacing: 24) {
                            ForEach(channels) { channel in
                                NavigationLink {
                                    MacStreamViewer(channel: channel)
                                } label: {
                                    preview(channel.stream)
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel("Watch Stream from \(channel.stream.handle)")
                                .contextMenu {
                                    Link("Open on Streamplace", destination: channel.url)
                                    ShareLink(item: channel.url)
                                }
                            }
                        }
                        .padding()
                    }
                    .safeAreaInset(edge: .top) {
                        if failed { Text("Couldn’t refresh streams. Showing the last available results.").padding(6) }
                    }
                } else if failed {
                    ContentUnavailableView {
                        Label("Streams Unavailable", systemImage: "wifi.exclamationmark")
                    } description: {
                        Text("Streamplace didn’t return a live directory.")
                    } actions: {
                        Button("Retry") { refreshID = UUID() }
                    }
                } else if channels != nil {
                    ContentUnavailableView("No Live Streams", systemImage: "dot.radiowaves.left.and.right")
                } else {
                    ProgressView("Loading Streams…")
                }
            }
            .navigationTitle("Streams")
            .toolbar { if !usesOverflowNavigation { streamToolbar } }
            .task(id: refreshID) {
                while !Task.isCancelled {
                    do {
                        let result = try await MacStreamChannel.live()
                        try Task.checkCancellation()
                        channels = result
                        failed = false
                    } catch {
                        guard !Task.isCancelled else { return }
                        failed = true
                    }
                    try? await Task.sleep(for: .seconds(60))
                }
            }
        }
        .toolbar { if usesOverflowNavigation { streamToolbar } }
    }

    @ToolbarContentBuilder
    private var streamToolbar: some ToolbarContent {
        ToolbarItemGroup(placement: .primaryAction) {
            if let viewer = app.viewerDID {
                NavigationLink {
                    MacStreamStudio(viewer: viewer).id(viewer)
                } label: {
                    Label("Livestream", systemImage: "video.badge.plus")
                }
            }
            Button("Refresh Streams", systemImage: "arrow.clockwise") { refreshID = UUID() }
            Menu("More Actions", systemImage: "ellipsis.circle") {
                Button("App Settings", systemImage: "gearshape", action: onOpenSettings)
            }
        }
    }

    private func preview(_ stream: StreamplaceDirectoryCache.Stream) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Color.black.aspectRatio(16.0 / 9, contentMode: .fit)
                .overlay {
                    AsyncImage(url: stream.poster) { image in
                        image.resizable().scaledToFill()
                    } placeholder: {
                        Image(systemName: "play.circle").font(.largeTitle).foregroundStyle(.white)
                    }
                }
                .overlay(alignment: .topLeading) {
                    HStack {
                        Text("Live").bold().padding(5).background(.red, in: .capsule)
                        if let count = stream.viewers {
                            Label(count.formatted(), systemImage: "eye").padding(5).background(.black.opacity(0.7), in: .capsule)
                        }
                    }
                    .foregroundStyle(.white)
                    .padding(8)
                }
                .clipShape(.rect(cornerRadius: 12))
            Text(stream.title).font(.headline).lineLimit(1)
            Text([stream.handle, stream.activity].compactMap { $0 }.joined(separator: " · "))
                .foregroundStyle(.secondary).lineLimit(1)
        }
        .contentShape(.rect)
    }
}
