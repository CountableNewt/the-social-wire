import Foundation

/// Tracks the topic field in the root-post composer, mirroring mu.social's draft rules:
/// follows the first hashtag until the author types, picks, or clears a topic.
struct EuroskyTopicDraft: Equatable, Sendable {
    var value: String
    var followsHashtag: Bool

    static let empty = EuroskyTopicDraft(value: "", followsHashtag: true)

    /// Returns the first `#hashtag` in post text, skipping `$cashtags`.
    static func firstHashtag(in text: String) -> String? {
        guard text.contains("#") else { return nil }
        guard let regex = try? NSRegularExpression(
            pattern: #"(?:^|[\s(\[“"'])#([^\s#$.,;:!?)\]}“"']+)"#
        ) else { return nil }
        let range = NSRange(text.startIndex..., in: text)
        for match in regex.matches(in: text, range: range) {
            guard match.numberOfRanges > 1,
                  let tagRange = Range(match.range(at: 1), in: text) else { continue }
            let raw = String(text[tagRange])
            if !raw.hasPrefix("$"), !EuroskyTopicTag.key(for: raw).isEmpty {
                return raw
            }
        }
        return nil
    }

    mutating func followFirstHashtag(in text: String) {
        guard followsHashtag else { return }
        let hashtag = Self.firstHashtag(in: text)
        let next = hashtag.map {
            EuroskyTopicTag.firstGraphemes(EuroskyTopicTag.clean($0), max: EuroskyTopicTag.maxGraphemes)
                .trimmingCharacters(in: .whitespacesAndNewlines)
        } ?? ""
        if !next.isEmpty, !value.isEmpty,
           EuroskyTopicTag.key(for: next) == EuroskyTopicTag.key(for: value) {
            return
        }
        value = next
    }

    mutating func applyKnownSpelling(_ displayName: String) {
        guard followsHashtag, !value.isEmpty else { return }
        guard EuroskyTopicTag.key(for: value) == EuroskyTopicTag.key(for: displayName) else { return }
        let normalized = EuroskyTopicTag.firstGraphemes(
            EuroskyTopicTag.clean(displayName),
            max: EuroskyTopicTag.maxGraphemes
        ).trimmingCharacters(in: .whitespacesAndNewlines)
        if !normalized.isEmpty {
            value = normalized
        }
    }

    mutating func applyStartingTopic(_ displayName: String) {
        guard followsHashtag else { return }
        let normalized = EuroskyTopicTag.firstGraphemes(
            EuroskyTopicTag.clean(displayName),
            max: EuroskyTopicTag.maxGraphemes
        ).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !EuroskyTopicTag.key(for: normalized).isEmpty else { return }
        value = normalized
        followsHashtag = false
    }

    mutating func choose(_ raw: String) {
        let limited = raw.count > EuroskyTopicTag.maxGraphemes
            ? EuroskyTopicTag.firstGraphemes(raw, max: EuroskyTopicTag.maxGraphemes)
            : raw
        value = limited
        followsHashtag = false
    }
}
