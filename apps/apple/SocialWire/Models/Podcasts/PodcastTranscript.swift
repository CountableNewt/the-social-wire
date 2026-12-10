import Foundation

struct PodcastTranscript: Codable, Hashable, Sendable {
    let text: String
    let cues: [PodcastTranscriptCue]
}
