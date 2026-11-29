import Foundation

/// Mention, link, and hashtag facets for post text, with UTF-8 byte ranges as Bluesky requires.
enum PostFacetEncoder {
    typealias HandleResolver = @Sendable (String) async -> String?

    /// Bluesky's mention syntax: `@handle` after start, whitespace, or `(`, with a dotted handle.
    static func mentionHandles(in text: String) -> [(range: Range<String.Index>, handle: String)] {
        let pattern = try? NSRegularExpression(pattern: #"(?:^|(?<=[\s(]))@([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+)"#)
        let nsText = text as NSString
        return (pattern?.matches(in: text, range: NSRange(location: 0, length: nsText.length)) ?? []).compactMap { match in
            guard let range = Range(match.range, in: text), let handle = Range(match.range(at: 1), in: text) else { return nil }
            return (range, String(text[handle]).lowercased())
        }
    }

    /// Resolves mentions first; unresolvable handles stay plain text, as on web.
    static func facets(for text: String, resolve: HandleResolver) async -> [JSONValue] {
        var dids: [String: String] = [:]
        for mention in mentionHandles(in: text) where dids[mention.handle] == nil {
            if let did = await resolve(mention.handle), did.hasPrefix("did:") { dids[mention.handle] = did }
        }
        return facets(for: text, mentions: dids)
    }

    static func facets(for text: String, mentions: [String: String] = [:]) -> [JSONValue] {
        var facets: [JSONValue] = []
        for mention in mentionHandles(in: text) {
            guard let did = mentions[mention.handle] else { continue }
            facets.append(facet(in: text, range: mention.range, feature: ["$type": .string("app.bsky.richtext.facet#mention"), "did": .string(did)]))
        }
        let nsText = text as NSString
        if let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) {
            for match in detector.matches(in: text, range: NSRange(location: 0, length: nsText.length)) {
                guard let url = match.url, ["http", "https"].contains(url.scheme?.lowercased() ?? ""),
                      let range = Range(match.range, in: text) else { continue }
                facets.append(facet(in: text, range: range, feature: ["$type": .string("app.bsky.richtext.facet#link"), "uri": .string(url.absoluteString)]))
            }
        }
        let tagPattern = try? NSRegularExpression(pattern: #"(?<![\w#])#([\p{L}\p{N}_]{1,64})"#)
        for match in tagPattern?.matches(in: text, range: NSRange(location: 0, length: nsText.length)) ?? [] {
            guard let range = Range(match.range, in: text), let tagRange = Range(match.range(at: 1), in: text) else { continue }
            facets.append(facet(in: text, range: range, feature: ["$type": .string("app.bsky.richtext.facet#tag"), "tag": .string(String(text[tagRange]))]))
        }
        return facets
    }

    private static func facet(in text: String, range: Range<String.Index>, feature: [String: JSONValue]) -> JSONValue {
        let start = text[..<range.lowerBound].utf8.count
        let end = start + text[range].utf8.count
        return .object([
            "index": .object(["byteStart": .number(Double(start)), "byteEnd": .number(Double(end))]),
            "features": .array([.object(feature)]),
        ])
    }
}
