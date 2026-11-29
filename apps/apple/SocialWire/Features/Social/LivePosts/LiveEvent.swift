import Foundation

/// An `app.thesocialwire.liveEvent` record. The value stays raw JSON so updates written from
/// iOS preserve fields owned by web (article references, timestamp settings, media).
struct LiveEvent: Identifiable, Hashable {
    let uri: String
    let cid: String
    let value: [String: JSONValue]

    var id: String { uri }

    static func == (lhs: Self, rhs: Self) -> Bool { lhs.uri == rhs.uri && lhs.cid == rhs.cid }
    func hash(into hasher: inout Hasher) { hasher.combine(uri); hasher.combine(cid) }

    var title: String { string("title") ?? "Live Post" }
    var destination: String { string("destination") ?? "bluesky" }
    var isEnded: Bool { string("endedAt") != nil }
    var isPublishableOnDevice: Bool { !isEnded }

    var destinationTitle: LocalizedStringResource {
        LivePostDestination(rawValue: destination)?.title ?? "Live Post"
    }

    var tags: [String] {
        guard case .array(let values) = value["tags"] else { return [] }
        return values.compactMap { if case .string(let tag) = $0 { tag } else { nil } }
    }

    var entryCount: Int {
        if case .array(let entries) = value["entries"] { return entries.count }
        return 0
    }

    var updatedAt: Date? { string("updatedAt").flatMap(SkejScheduleTime.parse) }

    func reference(_ key: String) -> [String: JSONValue]? {
        if case .object(let object) = value[key] { return object }
        return nil
    }

    private func string(_ key: String) -> String? {
        if case .string(let string) = value[key] { return string }
        return nil
    }
}
