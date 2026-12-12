import Foundation

/// `app.thesocialwire.podcast.defs#episode`; audio plays straight from the publisher.
struct PodcastEpisode: Codable, Identifiable, Hashable, Sendable {
    let id: String
    let showId: String
    let title: String
    let description: String?
    let publishedAt: String
    let audioUrl: String
    let audioMimeType: String?
    let durationSeconds: Double?
    let artworkUrl: String?
    let showArtworkUrl: String?
    let guid: String?
    let visibility: String?
    let chapterSourceUrl: String?
    let chapters: [PodcastChapter]?
    let transcripts: [PodcastTranscriptReference]?

    var isPrivate: Bool { visibility == "private" }
    var audioURL: URL? {
        guard let url = URL(string: audioUrl), ["https", "http"].contains(url.scheme?.lowercased() ?? "") else { return nil }
        return url
    }
    var publishedDate: Date? { ISO8601DateFormatter().date(from: publishedAt) }

    func activeChapter(at position: Double) -> PodcastChapter? {
        (chapters ?? []).filter { $0.startSeconds.isFinite && $0.startSeconds >= 0 && $0.startSeconds <= position }
            .max { $0.startSeconds < $1.startSeconds }
    }
}
