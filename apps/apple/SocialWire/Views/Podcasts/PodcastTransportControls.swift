import SwiftUI

/// Seek bar and skip/play controls for the episode loaded in the player.
struct PodcastTransportControls: View {
    @Bindable var player: PodcastPlaybackController
    let backSeconds: Int
    let forwardSeconds: Int
    @State private var scrubbing: Double?

    /// SF Symbols provide numbered skip glyphs only for common intervals.
    static func symbol(_ base: String, _ seconds: Int) -> String {
        [5, 10, 15, 30, 45, 60, 75, 90].contains(seconds) ? "\(base).\(seconds)" : base
    }

    private var total: Double { max(player.duration, player.episode?.durationSeconds ?? 0, 1) }

    var body: some View {
        VStack(spacing: 8) {
            Slider(value: Binding(get: { scrubbing ?? player.position }, set: { scrubbing = $0 }), in: 0...total) { editing in
                if !editing, let value = scrubbing { player.seek(value); scrubbing = nil }
            }
            .accessibilityLabel("Playback Position")
            .accessibilityValue("\(PodcastTime.format(player.position)) of \(PodcastTime.format(total))")
            HStack {
                Text(PodcastTime.format(scrubbing ?? player.position))
                Spacer()
                Text("-" + PodcastTime.format(max(0, total - (scrubbing ?? player.position))))
            }
            .font(.caption.monospacedDigit())
            .foregroundStyle(.secondary)
            HStack(spacing: 36) {
                Button("Back \(backSeconds) Seconds", systemImage: Self.symbol("gobackward", backSeconds)) { player.skip(-Double(backSeconds)) }
                Button(player.isPlaying ? "Pause" : "Play", systemImage: player.isPlaying ? "pause.circle.fill" : "play.circle.fill") {
                    player.isPlaying ? player.pause() : player.play()
                }
                .font(.system(size: 52))
                Button("Forward \(forwardSeconds) Seconds", systemImage: Self.symbol("goforward", forwardSeconds)) { player.skip(Double(forwardSeconds)) }
            }
            .labelStyle(.iconOnly)
            .font(.title)
            .buttonStyle(.plain)
            .sensoryFeedback(.impact(flexibility: .soft), trigger: player.isPlaying)
        }
    }
}
