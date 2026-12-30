import Foundation

/// Implements mu.social's `social.eurosky.topic:<topic>` post tag contract
/// (see `eurosky-social/topics` `docs/topic-tag.md`).
enum EuroskyTopicTag: Sendable {
    static let prefix = "social.eurosky.topic:"
    static let maxGraphemes = 40
    static let maxTagGraphemes = 64
    static let maxTagUTF8Bytes = 640
    static let maxPostTags = 8

    struct Parsed: Equatable, Hashable, Sendable {
        let display: String
        let key: String
    }

    /// Cleans a topic as displayed to readers: NFKC, control chars to spaces,
    /// invisible format chars removed (preserving ZWJ for emoji), single spaces,
    /// no leading `#`.
    static func clean(_ input: String) -> String {
        let normalized = input.precomposedStringWithCompatibilityMapping
        var scalars = String.UnicodeScalarView()
        scalars.reserveCapacity(normalized.unicodeScalars.count)
        for scalar in normalized.unicodeScalars {
            switch scalar.properties.generalCategory {
            case .control:
                scalars.append(" ")
            case .format:
                if scalar.value == 0x200D {
                    scalars.append(scalar)
                }
            default:
                scalars.append(scalar)
            }
        }
        let collapsed = String(scalars)
            .split(whereSeparator: \.isWhitespace)
            .joined(separator: " ")
        var trimmed = collapsed.trimmingCharacters(in: .whitespacesAndNewlines)
        while trimmed.hasPrefix("#") {
            trimmed.removeFirst()
        }
        return trimmed.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Grouping key: cleaned topic in lowercase, NFKC-normalized, with punctuation
    /// and whitespace removed so `#PhotoOfTheDay` matches `Photo of the Day`.
    static func key(for topic: String) -> String {
        let lowered = clean(topic)
            .lowercased()
            .precomposedStringWithCompatibilityMapping
        var scalars = String.UnicodeScalarView()
        scalars.reserveCapacity(lowered.unicodeScalars.count)
        for scalar in lowered.unicodeScalars {
            if scalar.properties.isWhitespace { continue }
            switch scalar.properties.generalCategory {
            case .connectorPunctuation, .dashPunctuation, .openPunctuation,
                 .closePunctuation, .initialPunctuation, .finalPunctuation,
                 .otherPunctuation, .spaceSeparator, .lineSeparator, .paragraphSeparator:
                continue
            default:
                scalars.append(scalar)
            }
        }
        return String(scalars)
    }

    static func firstGraphemes(_ text: String, max: Int) -> String {
        guard max > 0 else { return "" }
        return String(text.prefix(max))
    }

    /// Parses one `tags` entry, returning `nil` if it is not a valid Eurosky topic tag.
    static func parse(_ tag: String) -> Parsed? {
        guard tag.hasPrefix(prefix) else { return nil }
        guard tag.utf8.count <= maxTagUTF8Bytes, tag.count <= maxTagGraphemes else { return nil }
        let raw = String(tag.dropFirst(prefix.count))
        let display = clean(raw)
        let topicKey = key(for: display)
        guard !display.isEmpty, !topicKey.isEmpty else { return nil }
        return Parsed(display: display, key: topicKey)
    }

    /// Returns the first usable topic tag from a root post's `tags` array.
    /// Replies never carry a topic.
    static func topic(in tags: [String]?, isReply: Bool = false) -> Parsed? {
        guard !isReply, let tags else { return nil }
        for tag in tags {
            if let parsed = parse(tag) {
                return parsed
            }
        }
        return nil
    }

    /// Encodes a topic for writing into `app.bsky.feed.post`'s `tags`, safely
    /// truncating to 40 graphemes and 640 UTF-8 bytes.
    static func encode(_ input: String) -> String? {
        let cleaned = clean(input)
        guard !cleaned.isEmpty, !key(for: cleaned).isEmpty else { return nil }
        var keep = min(maxGraphemes, cleaned.count)
        var display = firstGraphemes(cleaned, max: keep).trimmingCharacters(in: .whitespacesAndNewlines)
        var tag = "\(prefix)\(display)"
        while keep > 1, tag.utf8.count > maxTagUTF8Bytes {
            keep -= 1
            display = firstGraphemes(cleaned, max: keep).trimmingCharacters(in: .whitespacesAndNewlines)
            tag = "\(prefix)\(display)"
        }
        guard !display.isEmpty, !key(for: display).isEmpty, tag.utf8.count <= maxTagUTF8Bytes else {
            return nil
        }
        return tag
    }

    /// Preserves unrelated tags while replacing any existing Eurosky topic tag.
    static func merge(existingTags: [String], topic: String?) -> [String] {
        let preserved = existingTags.filter { !$0.hasPrefix(prefix) }
        guard let topic, let encoded = encode(topic) else {
            return Array(preserved.prefix(maxPostTags))
        }
        return Array(preserved.prefix(maxPostTags - 1)) + [encoded]
    }

    /// Encodes a Eurosky topic name into QuillKit's `Route.hashtag(...)` payload.
    static func routePayload(for topic: String) -> String {
        let cleaned = clean(topic)
        return "\(prefix)\(cleaned.isEmpty ? topic : cleaned)"
    }

    /// Extracts the Eurosky topic name from a `Route.hashtag(...)` payload, or `nil` for ordinary hashtags.
    static func topicFromRoutePayload(_ payload: String) -> String? {
        guard payload.hasPrefix(prefix) else { return nil }
        let raw = String(payload.dropFirst(prefix.count))
        let cleaned = clean(raw)
        return cleaned.isEmpty ? nil : cleaned
    }
}
