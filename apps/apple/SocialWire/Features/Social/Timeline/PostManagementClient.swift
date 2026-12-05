import Feeds
import Foundation

struct PostManagementClient: Sendable {
    let did: String
    let query: AppServices.AppViewRequest
    let procedure: AppServices.AppViewProcedure
    var appViewQuery: AppServices.AppViewRequest? = nil

    nonisolated static func canEdit(createdAt: Date, updatedAt: String?, accountCreatedAt: Date?, now: Date = Date()) -> Bool {
        guard updatedAt == nil, let accountCreatedAt else { return false }
        return now.timeIntervalSince(accountCreatedAt) >= 7 * 24 * 60 * 60
            && (0...300).contains(now.timeIntervalSince(createdAt))
    }

    func delete(_ post: TimelinePost) async throws {
        let rkey = try ownedKey(post.uri)
        let body: [String: JSONValue] = ["repo": .string(did), "collection": .string("app.bsky.feed.post"),
                                        "rkey": .string(rkey), "swapRecord": .string(post.cid)]
        _ = try await procedure("com.atproto.repo.deleteRecord", JSONEncoder().encode(body))
    }

    func edit(_ post: TimelinePost, text: String, accountCreatedAt: Date?) async throws -> PostManagementStore.Edit {
        let rkey = try ownedKey(post.uri)
        var accountCreatedAt = accountCreatedAt
        if let appViewQuery {
            let profileData = try await appViewQuery("app.bsky.actor.getProfile", ["actor": did])
            let profile = try JSONDecoder().decode([String: JSONValue].self, from: profileData)
            guard profile["did"]?.string == did else { throw Failure.notOwner }
            accountCreatedAt = Self.date(profile["createdAt"]?.string)
        }
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, text.count <= 300, text.utf8.count <= 3000 else { throw Failure.invalidText }
        let headData = try await query("com.atproto.sync.getLatestCommit", ["did": did])
        let head = try JSONDecoder().decode([String: JSONValue].self, from: headData)
        guard let commit = head["cid"]?.string else { throw Failure.changed }
        let data = try await query("com.atproto.repo.getRecord", ["repo": did, "collection": "app.bsky.feed.post", "rkey": rkey])
        let result = try JSONDecoder().decode([String: JSONValue].self, from: data)
        guard var record = result["value"]?.object, result["cid"]?.string == post.cid,
              record["$type"]?.string == "app.bsky.feed.post",
              let original = record["text"]?.string, original != text,
              let created = Self.date(record["createdAt"]?.string),
              Self.canEdit(createdAt: created, updatedAt: record["updatedAt"]?.string, accountCreatedAt: accountCreatedAt)
        else { throw Failure.changed }
        let keptFacets = Self.preservedFacets(record["facets"], old: original, new: text)
        var facets = Self.sourceFacets(text, mentions: [:], preserving: keptFacets)
        if let appViewQuery {
            for mention in Self.mentionCandidates(text) {
                guard !Self.overlaps(start: mention.start, end: mention.end, facets: facets) else { continue }
                let resolved = try await appViewQuery("com.atproto.identity.resolveHandle", ["handle": mention.handle])
                let identity = try JSONDecoder().decode([String: JSONValue].self, from: resolved)
                guard let mentionDID = identity["did"]?.string else { continue }
                facets.append(Self.facet(start: mention.start, end: mention.end, feature: ["$type": .string("app.bsky.richtext.facet#mention"), "did": .string(mentionDID)]))
            }
        }
        guard Self.canEdit(createdAt: created, updatedAt: record["updatedAt"]?.string, accountCreatedAt: accountCreatedAt) else { throw Failure.changed }
        record["text"] = .string(text)
        record["facets"] = .array(facets)
        record["originalText"] = .string(original)
        let updatedAt = ISO8601DateFormatter().string(from: Date())
        record["updatedAt"] = .string(updatedAt)
        let writes: [JSONValue] = [
            .object(["$type": .string("com.atproto.repo.applyWrites#delete"), "collection": .string("app.bsky.feed.post"), "rkey": .string(rkey)]),
            .object(["$type": .string("com.atproto.repo.applyWrites#create"), "collection": .string("app.bsky.feed.post"), "rkey": .string(rkey), "value": .object(record)])
        ]
        let body: [String: JSONValue] = ["repo": .string(did), "validate": .bool(true), "swapCommit": .string(commit), "writes": .array(writes)]
        let computedCID = try await LivePostClient.cid(record)
        let response = try await procedure("com.atproto.repo.applyWrites", JSONEncoder().encode(body))
        let resultBody = try? JSONDecoder().decode([String: JSONValue].self, from: response)
        let cid: String
        if let returnedCID = resultBody?["results"]?.array?.last?.object?["cid"]?.string { cid = returnedCID }
        else { cid = computedCID }
        return PostManagementStore.Edit(cid: cid, text: text, originalText: original, updatedAt: updatedAt, facets: Self.timelineFacets(.array(facets)))
    }

    private func ownedKey(_ uri: String) throws -> String {
        let prefix = "at://\(did)/app.bsky.feed.post/"
        guard uri.hasPrefix(prefix) else { throw Failure.notOwner }
        let key = String(uri.dropFirst(prefix.count))
        guard !key.isEmpty, !key.contains(where: { "/?#".contains($0) }) else { throw Failure.notOwner }
        return key
    }

    nonisolated static func date(_ value: String?) -> Date? {
        guard let value else { return nil }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions.insert(.withFractionalSeconds)
        return formatter.date(from: value) ?? ISO8601DateFormatter().date(from: value)
    }

    /// Keep untouched links/mentions at their UTF-8 offsets through a text correction.
    nonisolated static func preservedFacets(_ value: JSONValue?, old: String, new: String) -> [JSONValue] {
        let oldBytes = Array(old.utf8), newBytes = Array(new.utf8)
        let prefix = zip(oldBytes, newBytes).prefix(while: { $0 == $1 }).count
        let suffix = zip(oldBytes.reversed(), newBytes.reversed()).prefix(while: { $0 == $1 }).count
        return (value?.array ?? []).compactMap { facet in
            guard var object = facet.object, let index = object["index"]?.object,
                  case .number(let start)? = index["byteStart"], case .number(let end)? = index["byteEnd"] else { return nil }
            if end <= Double(prefix) { return facet }
            if start >= Double(oldBytes.count - suffix) {
                let shift = Double(newBytes.count - oldBytes.count)
                object["index"] = .object(["byteStart": .number(start + shift), "byteEnd": .number(end + shift)])
                return .object(object)
            }
            return nil
        }
    }

    nonisolated static func sourceFacets(_ text: String, mentions: [String: String], preserving: [JSONValue] = []) -> [JSONValue] {
        var facets: [JSONValue] = []
        let code = codeRanges(text)
        if let expression = try? NSRegularExpression(pattern: #"\[([^\]\n]+)\]\((https?://[^\s)]+)\)"#) {
            for match in expression.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
                guard let whole = Range(match.range, in: text), !intersects(whole, ranges: code),
                      let label = Range(match.range(at: 1), in: text), let url = Range(match.range(at: 2), in: text) else { continue }
                facets.append(facet(start: text[..<label.lowerBound].utf8.count, end: text[..<label.upperBound].utf8.count,
                                    feature: ["$type": .string("app.bsky.richtext.facet#link"), "uri": .string(String(text[url]))]))
            }
        }
        // Explicit Markdown destinations replace retained facets on unchanged link labels.
        facets += preserving.filter { facet in
            guard let index = facet.object?["index"]?.object, case .number(let start)? = index["byteStart"], case .number(let end)? = index["byteEnd"] else { return false }
            let insideCode = code.contains { range in
                let a = text[..<range.lowerBound].utf8.count, b = text[..<range.upperBound].utf8.count
                return start < Double(b) && Double(a) < end
            }
            return !insideCode && !overlaps(start: Int(start), end: Int(end), facets: facets)
        }
        for mention in mentionCandidates(text) {
            guard let did = mentions.first(where: { $0.key.lowercased() == mention.handle.lowercased() })?.value,
                  !overlaps(start: mention.start, end: mention.end, facets: facets) else { continue }
            facets.append(facet(start: mention.start, end: mention.end,
                                feature: ["$type": .string("app.bsky.richtext.facet#mention"), "did": .string(did)]))
        }
        return detectFacets(text, preserving: facets)
    }

    nonisolated static func mentionCandidates(_ text: String) -> [(handle: String, start: Int, end: Int)] {
        guard let expression = try? NSRegularExpression(pattern: #"(?<![\w@])@([a-zA-Z0-9][a-zA-Z0-9.-]*\.[a-zA-Z]{2,})"#) else { return [] }
        let protected = protectedRanges(text)
        return expression.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap { match in
            guard let range = Range(match.range, in: text), !intersects(range, ranges: protected),
                  let handle = Range(match.range(at: 1), in: text) else { return nil }
            return (String(text[handle]), text[..<range.lowerBound].utf8.count, text[..<range.upperBound].utf8.count)
        }
    }

    nonisolated static func detectFacets(_ text: String, preserving: [JSONValue]) -> [JSONValue] {
        var facets = preserving
        let protected = protectedRanges(text)
        let patterns = [#"https?://[^\s<>`]+"#, #"(?<![\w#])#[\p{L}\p{N}_]+"#]
        for (kind, pattern) in patterns.enumerated() {
            guard let expression = try? NSRegularExpression(pattern: pattern) else { continue }
            for match in expression.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
                guard var range = Range(match.range, in: text), !intersects(range, ranges: protected) else { continue }
                if kind == 0 {
                    while range.lowerBound < range.upperBound, ".,;:!?)]}".contains(text[text.index(before: range.upperBound)]) {
                        range = range.lowerBound..<text.index(before: range.upperBound)
                    }
                }
                let label = String(text[range])
                let start = text[..<range.lowerBound].utf8.count, end = text[..<range.upperBound].utf8.count
                guard !overlaps(start: start, end: end, facets: facets) else { continue }
                let feature: [String: JSONValue] = kind == 0
                    ? ["$type": .string("app.bsky.richtext.facet#link"), "uri": .string(label)]
                    : ["$type": .string("app.bsky.richtext.facet#tag"), "tag": .string(String(label.dropFirst()))]
                facets.append(facet(start: start, end: end, feature: feature))
            }
        }
        return facets
    }

    nonisolated private static func codeRanges(_ text: String) -> [Range<String.Index>] {
        ranges(#"```[\s\S]*?(?:```|$)|`[^`\n]*(?:`|$)"#, in: text)
    }
    nonisolated private static func protectedRanges(_ text: String) -> [Range<String.Index>] {
        codeRanges(text) + ranges(#"\[[^\]\n]+\]\(https?://[^\s)]+\)"#, in: text)
    }
    nonisolated private static func ranges(_ pattern: String, in text: String) -> [Range<String.Index>] {
        guard let expression = try? NSRegularExpression(pattern: pattern) else { return [] }
        return expression.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap { Range($0.range, in: text) }
    }
    nonisolated private static func intersects(_ range: Range<String.Index>, ranges: [Range<String.Index>]) -> Bool {
        ranges.contains { $0.overlaps(range) }
    }

    nonisolated private static func facet(start: Int, end: Int, feature: [String: JSONValue]) -> JSONValue {
        .object(["index": .object(["byteStart": .number(Double(start)), "byteEnd": .number(Double(end))]), "features": .array([.object(feature)])])
    }

    nonisolated private static func overlaps(start: Int, end: Int, facets: [JSONValue]) -> Bool {
        facets.contains { facet in
            guard let index = facet.object?["index"]?.object,
                  case .number(let a)? = index["byteStart"], case .number(let b)? = index["byteEnd"] else { return false }
            return Double(start) < b && a < Double(end)
        }
    }

    nonisolated static func timelineFacets(_ value: JSONValue?) -> [TimelineFacet] {
        (value?.array ?? []).compactMap { facet in
            guard let object = facet.object, let index = object["index"]?.object,
                  case .number(let start)? = index["byteStart"], case .number(let end)? = index["byteEnd"] else { return nil }
            let features: [TimelineFacet.Feature] = (object["features"]?.array ?? []).compactMap { value in
                guard let feature = value.object else { return nil }
                switch feature["$type"]?.string {
                case "app.bsky.richtext.facet#mention": return feature["did"]?.string.map { .mention(did: $0) }
                case "app.bsky.richtext.facet#link": return feature["uri"]?.string.map { .link(uri: $0) }
                case "app.bsky.richtext.facet#tag": return feature["tag"]?.string.map { .tag($0) }
                default: return nil
                }
            }
            return TimelineFacet(byteStart: Int(start), byteEnd: Int(end), features: features)
        }
    }

    enum Failure: LocalizedError {
        case notOwner, changed, invalidText
        var errorDescription: String? {
            switch self {
            case .notOwner: "You can only change your own posts."
            case .changed: "This post changed or can no longer be edited. Reload it before trying again."
            case .invalidText: "Enter between 1 and 300 characters."
            }
        }
    }
}
