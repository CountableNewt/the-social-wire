import AVKit
import SwiftUI
import WebKit

struct ExternalMediaEmbedView: View {
    enum Player {
        case youtube(URL)
        case stream(URL)
    }

    let player: Player
    let destination: URL
    let title: String
    let description: String
    let thumbnail: URL?

    @State private var isPlaying = false
    @State private var streamPlayer: AVPlayer?
    @State private var liveStream: StreamplaceDirectoryCache.Stream?
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ZStack {
                if isPlaying {
                    switch player {
                    case .youtube(let url):
                        WebView(url: url)
                            .webViewBackForwardNavigationGestures(.disabled)
                    case .stream:
                        if let streamPlayer {
                            VideoPlayer(player: streamPlayer)
                        }
                    }
                } else {
                    Rectangle().fill(.black)
                    AsyncImage(url: liveStream?.poster ?? thumbnail) { image in
                        image.resizable().scaledToFill()
                    } placeholder: {
                        Color.clear
                    }
                    Button {
                        start()
                    } label: {
                        Image(systemName: "play.circle.fill")
                            .font(.system(size: 48))
                            .foregroundStyle(.white)
                            .shadow(radius: 4)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Play Video")
                }
            }
            .overlay(alignment: .topLeading) {
                if liveStream != nil {
                    Label("Live", systemImage: "dot.radiowaves.left.and.right")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.white)
                        .padding(6)
                        .background(.black.opacity(0.75), in: .capsule)
                        .padding(8)
                }
            }
            .overlay(alignment: .topTrailing) {
                if let viewers = liveStream?.viewers {
                    Label("\(viewers) Viewers", systemImage: "eye")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.white)
                        .padding(6)
                        .background(.black.opacity(0.75), in: .capsule)
                        .padding(8)
                }
            }
            .aspectRatio(16 / 9, contentMode: .fit)
            .clipped()
            Link(destination: destination) {
                VStack(alignment: .leading, spacing: 4) {
                    if let liveStream {
                        Text(liveStream.title).font(.subheadline.weight(.semibold)).lineLimit(2)
                        if let activity = liveStream.activity, !activity.isEmpty {
                            Text(activity).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        }
                    } else if !title.isEmpty { Text(title).font(.subheadline.weight(.semibold)).lineLimit(2) }
                    if !description.isEmpty { Text(description).font(.caption).foregroundStyle(.secondary).lineLimit(2) }
                    switch player {
                    case .youtube: Text("Open On YouTube").font(.caption).foregroundStyle(.secondary)
                    case .stream: Text("Open On Streamplace").font(.caption).foregroundStyle(.secondary)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(10)
            }
            .buttonStyle(.plain)
        }
        .background(.fill.quaternary, in: .rect(cornerRadius: 12))
        .clipShape(.rect(cornerRadius: 12))
        .overlay { RoundedRectangle(cornerRadius: 12).stroke(.separator, lineWidth: 0.5) }
        .task(id: destination) {
            liveStream = nil
            if case .stream(let url) = player,
               let actor = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "streamer" })?.value {
                let stream = await StreamplaceDirectoryCache.shared.stream(for: actor)
                guard !Task.isCancelled else { return }
                liveStream = stream
            }
        }
        .onDisappear { stop() }
        .onScrollVisibilityChange(threshold: 0.01) { visible in
            if !visible { stop() }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase != .active { stop() }
        }
    }

    private func start() {
        if case .stream(let url) = player {
            try? PlaybackAudioSession.configure()
            let player = AVPlayer(url: url)
            streamPlayer = player
            player.play()
        }
        isPlaying = true
    }

    private func stop() {
        streamPlayer?.pause()
        streamPlayer = nil
        isPlaying = false
    }
}
