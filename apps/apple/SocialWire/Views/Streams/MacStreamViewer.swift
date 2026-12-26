import AVKit
import SwiftUI

struct MacStreamViewer: View {
    @Environment(SocialWireAppModel.self) private var app
#if os(macOS)
    @Environment(\.openWindow) private var openWindow
#endif
    let channel: MacStreamChannel
    @State private var player = AVPlayer()
    @State private var showChat = true
    @State private var failed = false
    @State private var retry = UUID()

    var body: some View {
        VideoPlayer(player: player)
            .overlay {
                if failed {
                    ContentUnavailableView {
                        Label("Live Playback Unavailable", systemImage: "video.slash")
                    } description: {
                        Text("The stream may have ended.")
                    } actions: {
                        Button("Retry") { retry = UUID() }
                    }
                    .background(.regularMaterial)
                }
            }
            .task(id: retry) {
                failed = false
                let item = AVPlayerItem(url: channel.playlist)
                player.replaceCurrentItem(with: item)
                player.play()
                let updates = AsyncStream<AVPlayerItem.Status>.makeStream(bufferingPolicy: .bufferingNewest(1))
                let observation = item.observe(\.status, options: [.initial, .new]) { item, _ in
                    updates.continuation.yield(item.status)
                }
                defer {
                    observation.invalidate()
                    updates.continuation.finish()
                }
                for await status in updates.stream {
                    guard !Task.isCancelled else { return }
                    if status == .failed { failed = true; return }
                }
            }
            .onDisappear {
                player.pause()
                player.replaceCurrentItem(with: nil)
            }
            .navigationTitle(channel.stream.title)
#if os(macOS)
            .navigationSubtitle(channel.stream.handle)
#endif
            .toolbar {
#if os(macOS)
                Button("Open Mini Player", systemImage: "pip.enter") {
                    player.pause()
                    openWindow(id: "stream-player", value: channel.id)
                }
#endif
                ShareLink(item: channel.url)
                Link("Open on Streamplace", destination: channel.url)
                Toggle("Stream Chat", systemImage: "bubble.left.and.bubble.right", isOn: $showChat)
            }
            .inspector(isPresented: $showChat) {
                MacStreamChatView(channel: channel)
                    .id(app.viewerDID)
                    .inspectorColumnWidth(min: 240, ideal: 300, max: 480)
            }
    }
}
