import Foundation

/// Listener state in the viewer's personal Space: subscriptions, progress and settings.
@MainActor
struct PodcastSpaceStore {
    let space: PersonalSpaceClient

    private static func decode<Value: Decodable>(_ value: JSONValue) -> Value? {
        guard let data = try? JSONEncoder().encode(value) else { return nil }
        return try? JSONDecoder().decode(Value.self, from: data)
    }

    func subscriptions() async throws -> [PodcastSubscription] {
        var rows: [PodcastSubscription] = []
        var cursor: String?
        var seen = Set<String>()
        for _ in 0..<20 {
            let page = try await space.listRecords(collection: PodcastSubscription.collection, cursor: cursor)
            for record in page.records {
                guard var row: PodcastSubscription = Self.decode(record.value),
                      ["public", "private"].contains(row.kind), row.kind == "private" || row.showId != nil else { continue }
                row.rkey = record.uri.split(separator: "/").last.map(String.init) ?? ""
                rows.append(row)
            }
            guard let next = page.cursor, !seen.contains(next) else { break }
            seen.insert(next)
            cursor = next
        }
        return rows.sorted { $0.createdAt < $1.createdAt }
    }

    func save(_ subscription: PodcastSubscription) async throws -> PodcastSubscription {
        var saved = subscription
        saved.rkey = PodcastRecordKey.make(subscription.keySource)
        guard try await space.putRecord(collection: PodcastSubscription.collection, rkey: saved.rkey, record: subscription.record) else {
            throw SocialWireError.badResponse("Podcasts Require A Personal Space On Your PDS.")
        }
        return saved
    }

    func delete(_ subscription: PodcastSubscription) async throws {
        try await space.deleteRecord(collection: PodcastSubscription.collection, rkey: subscription.rkey)
    }

    func progress(maximum: Int = 500) async throws -> [String: PodcastProgress] {
        var rows: [String: PodcastProgress] = [:]
        var cursor: String?
        while rows.count < maximum {
            let page = try await space.listRecords(collection: PodcastProgress.collection, cursor: cursor)
            for record in page.records {
                if let row: PodcastProgress = Self.decode(record.value) { rows[row.episodeId] = row }
            }
            guard let next = page.cursor, next != cursor else { break }
            cursor = next
        }
        return rows
    }

    func progress(for episodeID: String) async throws -> PodcastProgress? {
        guard let record = try await space.getRecord(collection: PodcastProgress.collection, rkey: PodcastRecordKey.make(episodeID)) else { return nil }
        let row: PodcastProgress? = Self.decode(record.value)
        return row?.episodeId == episodeID ? row : nil
    }

    func write(_ progress: PodcastProgress) async throws {
        _ = try await space.putRecord(collection: PodcastProgress.collection, rkey: PodcastRecordKey.make(progress.episodeId), record: progress.record)
    }

    func settings() async throws -> PodcastSettings {
        guard let record = try await space.getRecord(collection: PodcastSettings.collection, rkey: "self"),
              let value: PodcastSettings = Self.decode(record.value) else { return PodcastSettings() }
        return value.normalized()
    }

    func write(_ settings: PodcastSettings) async throws {
        _ = try await space.putRecord(collection: PodcastSettings.collection, rkey: "self", record: settings.record)
    }
}
