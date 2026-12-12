import SwiftUI

/// Compact player shown above the tab bar while an episode is loaded.
struct PodcastNowPlayingBar: View {
    @Bindable var player: PodcastPlaybackController
    let onOpen: () -> Void

    var body: some View {
        if let episode = player.episode {
            HStack(spacing: 12) {
                Button(action: onOpen) {
                    HStack(spacing: 12) {
                        PodcastArtworkView(url: episode.artworkUrl ?? episode.showArtworkUrl, size: 40)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(episode.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                            Text(player.showTitle ?? "").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        }
                        Spacer(minLength: 0)
                    }
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityHint("Shows The Episode")
                Button(player.isPlaying ? "Pause" : "Play", systemImage: player.isPlaying ? "pause.fill" : "play.fill") {
                    player.isPlaying ? player.pause() : player.play()
                }
                .labelStyle(.iconOnly)
                .font(.title3)
                .buttonStyle(.plain)
                .frame(minWidth: 44, minHeight: 44)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .background(.regularMaterial, in: .rect(cornerRadius: 16))
            .padding(.horizontal, 12)
            .padding(.bottom, 4)
        }
    }
}
