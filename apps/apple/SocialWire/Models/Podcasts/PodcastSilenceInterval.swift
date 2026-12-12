import Foundation

/// A pause the player can skip; `start` and `end` already include speech-edge padding.
struct PodcastSilenceInterval: Codable, Hashable, Sendable {
    let start: Double
    let end: Double

    func destination(at position: Double) -> Double? {
        guard start.isFinite, end.isFinite, position.isFinite, start >= 0, end > start,
              position >= start, position < end - 0.05 else { return nil }
        return end
    }
}
