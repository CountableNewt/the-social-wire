import SwiftUI

struct PodcastEpisodeRow: View {
    let episode: PodcastEpisode
    let progress: PodcastProgress?
    let isPlaying: Bool

    private var detail: String {
        var parts: [String] = []
        if let date = episode.publishedDate { parts.append(date.formatted(date: .abbreviated, time: .omitted)) }
        let duration = progress?.durationMs.map { Double($0) / 1000 } ?? episode.durationSeconds
        if progress?.completed == true {
            parts.append("Played")
        } else if let progress, progress.positionMs > 0, let duration {
            parts.append("\(PodcastTime.format(duration - progress.positionSeconds)) Left")
        } else if let duration {
            parts.append(PodcastTime.format(duration))
        }
        if isPlaying { parts.append("Playing") }
        return parts.joined(separator: " · ")
    }

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            PodcastArtworkView(url: episode.artworkUrl ?? episode.showArtworkUrl, size: 48)
            VStack(alignment: .leading, spacing: 4) {
                Text(episode.title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(progress?.completed == true ? .secondary : .primary)
                    .lineLimit(2)
                Text(detail).font(.caption).foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}
