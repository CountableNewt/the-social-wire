import Foundation

struct FeedPosition: Codable, Equatable, Sendable {
    let entryId: String
    let publishedAt: String
    let updatedAt: String

    init(entryId: String, publishedAt: String, updatedAt: String) {
        self.entryId = entryId
        self.publishedAt = publishedAt
        self.updatedAt = updatedAt
    }

    init?(value: JSONValue?) {
        guard let fields = value?.object, let entryId = fields["entryId"]?.string, !entryId.isEmpty,
              let publishedAt = fields["publishedAt"]?.string, DateFormatters.date(from: publishedAt) != nil,
              let updatedAt = fields["updatedAt"]?.string, DateFormatters.date(from: updatedAt) != nil else { return nil }
        self.init(entryId: entryId, publishedAt: publishedAt, updatedAt: updatedAt)
    }

    var value: JSONValue {
        .object(["entryId": .string(entryId), "publishedAt": .string(publishedAt), "updatedAt": .string(updatedAt)])
    }

    func nearbyEntry(in entries: [EntryListItem]) -> EntryListItem? {
        guard let date = DateFormatters.date(from: publishedAt) else { return nil }
        var nearest: EntryListItem?
        var nearestDate = Date.distantPast
        for entry in entries {
            guard let published = DateFormatters.date(from: entry.publishedAt),
                  published <= date, published > nearestDate else { continue }
            nearest = entry
            nearestDate = published
        }
        return nearest
    }

    func isNewer(than other: Self?) -> Bool {
        guard let timestamp = DateFormatters.date(from: updatedAt) else { return false }
        guard let other, let previous = DateFormatters.date(from: other.updatedAt) else { return true }
        return timestamp > previous
    }
}

struct FeedPositionScope: Hashable {
    let viewer: String
    let key: String

    init?(viewer: String?, selection: FeedSelection, filter: ReaderFilter) {
        guard let viewer, let source = selection.topLevelSource, source.supportsReadState else { return nil }
        self.viewer = viewer
        key = source.preferenceKey + filter.rawValue
    }

    var storageKey: String { "the-social-wire.feed-position.v1:\(viewer):\(key)" }

    func load() -> FeedPosition? {
        guard let data = UserDefaults.standard.data(forKey: storageKey) else { return nil }
        return try? JSONDecoder().decode(FeedPosition.self, from: data)
    }

    func store(_ anchor: FeedPosition) {
        guard anchor.isNewer(than: load()), let data = try? JSONEncoder().encode(anchor) else { return }
        UserDefaults.standard.set(data, forKey: storageKey)
    }
}
