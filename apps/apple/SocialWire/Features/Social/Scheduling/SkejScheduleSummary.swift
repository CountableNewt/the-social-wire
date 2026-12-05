import Foundation

/// One `at.skej.schedule` entry as returned by the Gateway's Skej proxy.
/// The record is kept as raw JSON so updates round-trip fields this client doesn't model.
struct SkejScheduleSummary: Decodable, Identifiable, Hashable {
    /// Identity plus the fields a mutation changes; the raw record isn't `Hashable`.
    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.id == rhs.id && lhs.status == rhs.status && lhs.scheduledAt == rhs.scheduledAt
    }

    func hash(into hasher: inout Hasher) {
        hasher.combine(id)
        hasher.combine(status)
        hasher.combine(scheduledAt)
    }

    struct Failure: Decodable, Hashable {
        let message: String
        let code: String?
    }

    let rkey: String
    let did: String
    let scheduleUri: String
    let scheduledAt: String
    let status: SkejScheduleStatus
    let record: [String: JSONValue]
    let attempts: Int?
    let lastError: Failure?
    let publishedUri: String?

    var id: String { scheduleUri }

    /// Calendar projections share a schedule identity; preserve separate publishing accounts.
    static func deduplicated(_ values: [Self]) -> [Self] {
        var results: [Self] = []
        var positions: [String: Int] = [:]
        for value in values {
            if let index = positions[value.scheduleUri] {
                let currentDate = results[index].record["updatedAt"]?.string.flatMap(SkejScheduleTime.parse) ?? .distantPast
                let incomingDate = value.record["updatedAt"]?.string.flatMap(SkejScheduleTime.parse) ?? .distantPast
                if incomingDate >= currentDate { results[index] = value }
            } else {
                positions[value.scheduleUri] = results.count
                results.append(value)
            }
        }
        return results
    }

    var date: Date? { SkejScheduleTime.parse(scheduledAt) }

    var recordType: String? {
        if case .string(let value) = record["recordType"] { return value }
        return nil
    }

    var isArticle: Bool { recordType == "site.standard.document" }

    /// The first post's text, or an article's title.
    var previewText: String {
        if case .array(let posts) = record["posts"], case .object(let first) = posts.first,
           case .string(let text) = first["text"] { return text }
        if case .string(let title) = record["title"] { return title }
        if case .object(let shadow) = record["shadowRecord"], case .string(let title) = shadow["title"] { return title }
        return ""
    }

    /// Mirrors web `summary()` validation: the entry must belong to the viewer and be well formed.
    func isValid(for viewer: String) -> Bool {
        did == viewer
            && rkey.range(of: #"^[a-zA-Z0-9._~:-]{1,512}$"#, options: .regularExpression) != nil
            && scheduleUri == "at://\(viewer)/at.skej.schedule/\(rkey)"
            && date != nil
    }
}
