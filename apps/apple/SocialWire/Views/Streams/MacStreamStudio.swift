import AVKit
import ImageIO
import SwiftUI
import UniformTypeIdentifiers

struct MacStreamStudio: View {
    @Environment(SocialWireAppModel.self) private var app
    let viewer: String
    @State private var customNode = ""
    @State private var node = MacStreamNode.hosted
    @State private var ingests = [MacStreamNode.Ingest]()
    @State private var history = [MacStreamAnnouncement]()
    @State private var selected: MacStreamAnnouncement?
    @State private var title = ""
    @State private var tags = ""
    @State private var thumbnail: JSONValue?
    @State private var failure: String?
    @State private var nodeFailure: String?
    @State private var busy = false
    @State private var importing = false
    @State private var confirmStart = false
    @State private var confirmEnd = false
    @State private var preview: AVPlayer?
    @State private var showChat = true

    private var publisher: MacStreamPublisher { MacStreamPublisher(xrpc: app.xrpc, viewer: viewer) }
    private var channel: MacStreamChannel? { MacStreamChannel(viewer: viewer, node: node) }

    var body: some View {
        Form {
            setup
            details
            if let failure { Text(failure).foregroundStyle(.red) }
            Section("Your Livestreams") {
                Button("Refresh Livestreams") { run { try await refresh() } }
                if history.isEmpty { Text("No Livestreams Yet").foregroundStyle(.secondary) }
                ForEach(history) { item in
                    Button { select(item) } label: {
                        HStack {
                            Text(item.title)
                            Spacer()
                            Text(item.created, style: .date)
                            Text(item.ended ? "Ended" : "Announced").foregroundStyle(.secondary)
                        }
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .formStyle(.grouped)
        .disabled(busy)
        .navigationTitle("Livestream")
        .toolbar {
            if busy { ProgressView().controlSize(.small) }
            Toggle("Stream Chat", systemImage: "bubble.left.and.bubble.right", isOn: $showChat)
        }
        .inspector(isPresented: $showChat) {
            if let channel {
                MacStreamChatView(channel: channel)
                    .id(node.origin)
                    .inspectorColumnWidth(min: 240, ideal: 300, max: 480)
            }
        }
        .task(id: node.origin) {
            ingests = []
            nodeFailure = nil
            do {
                let servers = try await node.ingests()
                try Task.checkCancellation()
                ingests = servers
            } catch { if !Task.isCancelled { nodeFailure = error.localizedDescription } }
        }
        .task {
            do { try await refresh() } catch { if !Task.isCancelled { failure = error.localizedDescription } }
        }
        .onDisappear { stopPreview() }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.jpeg, .png, .webP, .gif]) { result in
            run { try await upload(result.get()) }
        }
    }

    private var setup: some View {
        Section("Broadcast Setup") {
            TextField("Custom Node", text: $customNode, prompt: Text("https://stream.example.com"))
            HStack {
                Button("Hosted Streamplace") { connect(.hosted) }
                Button("Connect Node") {
                    guard let custom = MacStreamNode(customNode) else {
                        nodeFailure = "Enter a public HTTPS node origin."
                        return
                    }
                    connect(custom)
                }
            }
            LabeledContent("Connected Node", value: node.origin)
            if let nodeFailure { Text(nodeFailure).foregroundStyle(.red) }
            ForEach(ingests.indices, id: \.self) { index in
                let server = ingests[index]
                LabeledContent("\(server.type.uppercased()) Server") { Text(server.url).textSelection(.enabled) }
            }
            MacStreamKeyControls(viewer: viewer, canGenerate: !ingests.isEmpty)
                .id(node.origin)
            Text("In OBS, use Custom Service, H.264, one-second keyframes and bframes=0. Start and stop your encoder separately.")
                .font(.caption).foregroundStyle(.secondary)
            Button(preview == nil ? "Show Preview" : "Hide Preview") {
                if preview != nil { stopPreview() }
                else if let channel {
                    let player = AVPlayer(url: channel.playlist)
                    player.isMuted = true
                    player.play()
                    preview = player
                }
            }
            if let preview { VideoPlayer(player: preview).aspectRatio(16.0 / 9, contentMode: .fit) }
        }
    }

    private var details: some View {
        Section("Livestream Details") {
            TextField("Title", text: $title)
            TextField("Tags", text: $tags, prompt: Text("tech, lang:en"))
            HStack {
                Button("Choose Thumbnail…") { importing = true }
                if let mime = thumbnail?.object?["mimeType"]?.string { Text(mime) }
            }
            if let selected {
                LabeledContent("Started", value: selected.created.formatted())
                if let end = selected.record["endedAt"]?.string, let date = DateFormatters.date(from: end) {
                    LabeledContent("Ended", value: date.formatted())
                }
            }
            HStack {
                if let selected {
                    Button("Save Details") { save() }.disabled(selected.ended)
                    Button("End Livestream", role: .destructive) { confirmEnd = true }
                        .disabled(selected.ended)
                        .confirmationDialog("End Livestream?", isPresented: $confirmEnd) {
                            Button("End Livestream", role: .destructive) { save(ending: true) }
                        } message: { Text("This ends the public announcement. Stop your encoder separately.") }
                } else {
                    Button("Start Livestream") { confirmStart = true }
                        .disabled(ingests.isEmpty || title.isEmpty || history.contains { !$0.ended })
                        .confirmationDialog("Start Livestream?", isPresented: $confirmStart) {
                            Button("Publish Announcement") { save() }
                        } message: { Text("This publishes the announcement now. Start your encoder separately.") }
                }
                Button("New Livestream") { select(nil) }
            }
        }
    }

    private func refresh() async throws {
        let items = try await publisher.history()
        try Task.checkCancellation()
        history = items
    }

    private func select(_ item: MacStreamAnnouncement?) {
        selected = item
        title = item?.title ?? ""
        tags = item?.tags ?? ""
        thumbnail = item?.record["thumb"]
        failure = nil
    }

    private func connect(_ value: MacStreamNode) {
        nodeFailure = nil
        guard node != value else { return }
        stopPreview()
        node = value
        ingests = []
    }

    private func stopPreview() {
        preview?.pause()
        preview = nil
    }

    private func run(_ action: @escaping @MainActor () async throws -> Void) {
        guard !busy else { return }
        busy = true
        failure = nil
        Task {
            defer { busy = false }
            do { try await action() } catch { failure = error.localizedDescription }
        }
    }

    private func save(ending: Bool = false) {
        run {
            var value: [String: JSONValue]
            if ending {
                guard let selected else { return }
                value = selected.record
                value["endedAt"] = .string(DateFormatters.string())
            } else {
                value = try MacStreamAnnouncement.details(title: title, tags: tags, thumbnail: thumbnail,
                                                          node: node, viewer: viewer, existing: selected, now: Date())
            }
            let item = try await publisher.publish(value, existing: selected)
            select(item)
            history.removeAll { $0.key == item.key }
            history.insert(item, at: 0)
        }
    }

    private func upload(_ url: URL) async throws {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        guard let data = try file.read(upToCount: 1_000_001), data.count <= 1_000_000,
              let source = CGImageSourceCreateWithData(data as CFData, nil),
              let identifier = CGImageSourceGetType(source), let type = UTType(identifier as String),
              [UTType.jpeg, .png, .webP, .gif].contains(type), let mime = type.preferredMIMEType else {
            throw SocialWireError.badResponse("Choose a PNG, JPEG, WebP or GIF up to 1 MB.")
        }
        let blob = try await app.xrpc.uploadBlob(data: data, mimeType: mime, expectedViewer: viewer)
        guard app.viewerDID == viewer, blob.mimeType == mime, blob.size == data.count, blob.type == "blob" else {
            throw SocialWireError.badResponse("Couldn’t verify the uploaded thumbnail.")
        }
        thumbnail = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(blob))
    }
}
