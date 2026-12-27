import ATProtoCore
import Foundation

/// A structural reference to a Bluesky `app.bsky.feed.post` extracted from any
/// ATProto/Bluesky client URL or raw `at://` URI.
struct BlueskyPostLink: Equatable, Hashable, Sendable {
    let rawValue: String
    let url: URL?
    let actor: String
    let rkey: String

    static func parse(_ raw: String) -> BlueskyPostLink? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        if trimmed.hasPrefix("at://") {
            return parseAtPostURI(trimmed, rawValue: trimmed, originalURL: URL(string: trimmed))
        }
        guard let url = URL(string: trimmed) else { return nil }
        return parse(url)
    }

    static func parse(_ url: URL) -> BlueskyPostLink? {
        parse(url, depth: 0)
    }

    /// Finds the first Bluesky post link in plain composer text.
    static func first(in text: String) -> BlueskyPostLink? {
        guard let expression = try? NSRegularExpression(pattern: #"(?:https?:\/\/|at:\/\/)[^\s<>`]+"#) else {
            return nil
        }
        let matches = expression.matches(in: text, range: NSRange(text.startIndex..., in: text))
        for match in matches {
            guard let range = Range(match.range, in: text) else { continue }
            let candidate = String(text[range]).trimmingCharacters(in: CharacterSet(charactersIn: ".,;:!?)]}"))
            if let parsed = parse(candidate) {
                return parsed
            }
        }
        return nil
    }

    private static func parse(_ url: URL, depth: Int) -> BlueskyPostLink? {
        guard let scheme = url.scheme?.lowercased() else { return nil }
        if scheme == "at" {
            return parseAtPostURI(url.absoluteString, rawValue: url.absoluteString, originalURL: url)
        }
        guard (scheme == "http" || scheme == "https"),
              url.user == nil,
              url.password == nil,
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            return nil
        }

        if let direct = parsePathAndQuery(
            path: components.percentEncodedPath,
            queryItems: components.queryItems ?? [],
            originalURL: url
        ) {
            return direct
        }

        // Hash-routed clients such as deck.blue (/#/profile/...) and Klearsky (/#/post?uri=at://...).
        if let fragment = components.percentEncodedFragment, fragment.hasPrefix("/") {
            let parts = fragment.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false)
            let hashPath = String(parts[0])
            let hashQueryItems: [URLQueryItem]
            if parts.count == 2 {
                var queryComponents = URLComponents()
                queryComponents.percentEncodedQuery = String(parts[1])
                hashQueryItems = queryComponents.queryItems ?? []
            } else {
                hashQueryItems = []
            }
            if let fromHash = parsePathAndQuery(path: hashPath, queryItems: hashQueryItems, originalURL: url) {
                return fromHash
            }
        }

        // Wrapper viewers such as skyview.social/?url=<encoded-post-url> (single unwrap).
        if depth == 0,
           let wrapped = components.queryItems?.first(where: { $0.name == "url" })?.value,
           let inner = parse(wrapped) {
            return BlueskyPostLink(rawValue: url.absoluteString, url: url, actor: inner.actor, rkey: inner.rkey)
        }

        return nil
    }

    private static func parsePathAndQuery(
        path: String,
        queryItems: [URLQueryItem],
        originalURL: URL
    ) -> BlueskyPostLink? {
        let trimmedPath = path.hasSuffix("/") && path.count > 1 ? String(path.dropLast()) : path
        let rawSegments = trimmedPath.split(separator: "/", omittingEmptySubsequences: true).map(String.init)

        // Standard Bluesky & third-party client route: /profile/<actor>/post/<rkey>
        if rawSegments.count == 4, rawSegments[0] == "profile", rawSegments[2] == "post",
           let actor = validActor(rawSegments[1]),
           let rkey = validRkey(rawSegments[3]) {
            return BlueskyPostLink(rawValue: originalURL.absoluteString, url: originalURL, actor: actor, rkey: rkey)
        }

        // Ouranos route: /dashboard/user/<actor>/post/<rkey>
        if rawSegments.count == 5, rawSegments[0] == "dashboard", rawSegments[1] == "user", rawSegments[3] == "post",
           let actor = validActor(rawSegments[2]),
           let rkey = validRkey(rawSegments[4]) {
            return BlueskyPostLink(rawValue: originalURL.absoluteString, url: originalURL, actor: actor, rkey: rkey)
        }

        // ATProto record explorers (pdsls.dev, atproto.at, atp.tools): /at://<actor>/app.bsky.feed.post/<rkey>, /at:/..., /at/...
        if rawSegments.count == 4,
           (rawSegments[0] == "at:" || rawSegments[0] == "at"),
           rawSegments[2] == "app.bsky.feed.post",
           let actor = validActor(rawSegments[1]),
           let rkey = validRkey(rawSegments[3]) {
            return BlueskyPostLink(rawValue: originalURL.absoluteString, url: originalURL, actor: actor, rkey: rkey)
        }

        // Social Wire (/social/post?uri=at://...) and generic /post?uri=at://... or /thread?uri=at://...
        if rawSegments == ["social", "post"] || rawSegments == ["post"] || rawSegments == ["thread"],
           let uriParam = queryItems.first(where: { $0.name == "uri" })?.value {
            return parseAtPostURI(uriParam, rawValue: originalURL.absoluteString, originalURL: originalURL)
        }

        return nil
    }

    private static func parseAtPostURI(_ raw: String, rawValue: String, originalURL: URL?) -> BlueskyPostLink? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix("at://") else { return nil }
        let remainder = trimmed.dropFirst(5)
        let cleaned = remainder.hasSuffix("/") ? remainder.dropLast() : remainder
        let parts = cleaned.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 3,
              parts[1] == "app.bsky.feed.post",
              let actor = validActor(parts[0]),
              let rkey = validRkey(parts[2]) else {
            return nil
        }
        return BlueskyPostLink(rawValue: rawValue, url: originalURL, actor: actor, rkey: rkey)
    }

    private static func validActor(_ encoded: String) -> String? {
        guard let decoded = encoded.removingPercentEncoding, !decoded.isEmpty else { return nil }
        if (try? DID(decoded)) != nil {
            return decoded
        }
        if (try? Handle(decoded)) != nil {
            return decoded.lowercased()
        }
        return nil
    }

    private static func validRkey(_ encoded: String) -> String? {
        guard let decoded = encoded.removingPercentEncoding,
              (try? RecordKey(decoded)) != nil else {
            return nil
        }
        return decoded
    }
}
