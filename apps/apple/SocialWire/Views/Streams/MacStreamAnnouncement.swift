import Foundation

struct MacStreamAnnouncement: Identifiable {
    static let collection = "place.stream.livestream"
    let key: String
    let cid: String
    let record: [String: JSONValue]
    let created: Date
    let title: String
    var id: String { key }
    var ended: Bool { record["endedAt"]?.string != nil }
    var tags: String { record["tags"]?.array?.compactMap(\.string).joined(separator: ", ") ?? "" }

    init(_ item: RepoRecord<[String: JSONValue]>, viewer: String) throws {
        let prefix = "at://\(viewer)/\(Self.collection)/"
        let key = String(item.uri.dropFirst(prefix.count))
        guard item.uri.hasPrefix(prefix), key.wholeMatch(of: /[a-zA-Z0-9._~:-]+/) != nil,
              let cid = item.cid, !cid.isEmpty, item.value["$type"]?.string == Self.collection,
              let title = item.value["title"]?.string, let timestamp = item.value["createdAt"]?.string,
              let date = DateFormatters.date(from: timestamp) else {
            throw SocialWireError.badResponse("The PDS returned an invalid livestream.")
        }
        self.key = key
        self.cid = cid
        self.record = item.value
        self.created = date
        self.title = title
    }

    static func details(title: String, tags: String, thumbnail: JSONValue?, node: MacStreamNode,
                        viewer: String, existing: Self?, now: Date) throws -> [String: JSONValue] {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, title.count <= 140, title.utf8.count <= 1400 else {
            throw SocialWireError.badResponse("Enter a title of 1–140 characters.")
        }
        let values = tags.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        guard values.count <= 10, values.allSatisfy({ $0.wholeMatch(of: /[a-zA-Z0-9:]{1,64}/) != nil }) else {
            throw SocialWireError.badResponse("Use up to 10 tags of 1–64 letters, numbers or colons.")
        }
        if let original = existing?.record["url"]?.string, MacStreamNode(original) != node {
            throw SocialWireError.badResponse("Connect to this livestream’s original node before editing.")
        }
        guard existing?.ended != true else { throw SocialWireError.badResponse("This livestream already ended.") }
        var seen = Set<String>()
        var record = existing?.record ?? ["createdAt": .string(DateFormatters.string(from: now))]
        record["$type"] = .string(collection)
        record["title"] = .string(trimmed)
        record["tags"] = .array(values.filter { seen.insert($0).inserted }.map(JSONValue.string))
        record["url"] = .string(node.origin)
        record["canonicalUrl"] = .string("\(node.origin)/\(viewer)")
        if let thumbnail { record["thumb"] = thumbnail }
        return record
    }
}
