import Foundation

/// Skej scheduling for one viewer through the Social Wire Gateway, mirroring web
/// `skejSchedulingClient.ts`. Every response is checked against the viewer it was asked for.
@MainActor
struct SkejSchedulingClient {
    let gateway: SocialWireGatewayClient
    let viewerDID: String
    let resolveHandle: PostFacetEncoder.HandleResolver

    private struct ListResponse: Decodable { let records: [SkejScheduleSummary] }
    private struct SessionResponse: Decodable { let did: String? }
    private struct ErrorResponse: Decodable { let error: String? }

    /// Whether Skej holds a publishing grant for this account.
    func isConnected() async throws -> Bool {
        do {
            let session: SessionResponse = try await request("at.skej.actor.getSession")
            guard session.did == viewerDID else { throw SkejSchedulingError.invalidResponse }
            return true
        } catch SkejSchedulingError.needsConnection {
            return false
        }
    }

    func list() async throws -> [SkejScheduleSummary] {
        let response: ListResponse = try await request("at.skej.schedule.list", query: ["accountDid": viewerDID])
        guard response.records.count <= 1000, response.records.allSatisfy({ $0.isValid(for: viewerDID) }) else {
            throw SkejSchedulingError.invalidResponse
        }
        return SkejScheduleSummary.deduplicated(response.records)
    }

    func schedulePost(text: String, at date: Date) async throws -> SkejScheduleSummary {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, text.count <= 300, text.utf8.count <= 3000 else { throw SkejSchedulingError.invalidText }
        let scheduled = try SkejScheduleTime.validate(date)
        let now = SkejScheduleTime.string(.now)
        let publishRkey = UUID().uuidString.lowercased()
        var post: [String: JSONValue] = ["text": .string(text), "publishRkey": .string(publishRkey)]
        let facets = await PostFacetEncoder.facets(for: text, resolve: resolveHandle)
        if !facets.isEmpty { post["facets"] = .array(facets) }
        let record: [String: JSONValue] = [
            "$type": .string("at.skej.schedule"),
            "scheduledAt": .string(scheduled),
            "timezonePolicy": .string("absolute_utc"),
            "userTimezone": .string(TimeZone.current.identifier),
            "createdAt": .string(now), "updatedAt": .string(now),
            "status": .string("scheduled"),
            "recordType": .string("app.bsky.feed.post"),
            "publishRkey": .string(publishRkey),
            "retry": .object(["attemptCount": .number(0), "maxAttempts": .number(8)]),
            "posts": .array([.object(post)]),
        ]
        return try await mutate("at.skej.schedule.create", body: ["accountDid": .string(viewerDID), "record": .object(record)])
    }

    func createArticleSchedule(_ record: [String: JSONValue]) async throws -> SkejScheduleSummary {
        try await mutate("at.skej.schedule.create", body: ["accountDid": .string(viewerDID), "record": .object(record)])
    }

    func reschedule(_ item: SkejScheduleSummary, to date: Date) async throws -> SkejScheduleSummary {
        guard item.status.isEditable, item.isValid(for: viewerDID) else { throw SkejSchedulingError.notEditable }
        let scheduled = try SkejScheduleTime.validate(date)
        var record = item.record
        record["scheduledAt"] = .string(scheduled)
        record["updatedAt"] = .string(SkejScheduleTime.string(.now))
        record["status"] = .string("scheduled")
        if item.isArticle, case .object(var shadow) = record["shadowRecord"] {
            shadow["publishedAt"] = .string(scheduled)
            if shadow["updatedAt"] != nil { shadow["updatedAt"] = .string(scheduled) }
            record["shadowRecord"] = .object(shadow)
        }
        return try await mutate("at.skej.schedule.update", body: [
            "accountDid": .string(viewerDID), "rkey": .string(item.rkey), "record": .object(record),
        ])
    }

    func cancel(_ item: SkejScheduleSummary) async throws -> SkejScheduleSummary {
        guard item.status.isEditable, item.isValid(for: viewerDID) else { throw SkejSchedulingError.notEditable }
        return try await mutate("at.skej.schedule.cancel", body: ["accountDid": .string(viewerDID), "rkey": .string(item.rkey)])
    }

    /// The browser flow that grants Skej publishing access for this account.
    var connectURL: URL? {
        var components = URLComponents(url: SocialWireAPIEnvironment.baseURL.appending(path: "/oauth/scheduling/start"),
                                       resolvingAgainstBaseURL: false)
        components?.queryItems = [URLQueryItem(name: "accountDid", value: viewerDID)]
        return components?.url
    }

    private func mutate(_ method: String, body: [String: JSONValue]) async throws -> SkejScheduleSummary {
        let summary: SkejScheduleSummary = try await request(method, body: try JSONEncoder().encode(body))
        guard summary.isValid(for: viewerDID) else { throw SkejSchedulingError.invalidResponse }
        return summary
    }

    private func request<T: Decodable>(_ method: String, query: [String: String] = [:], body: Data? = nil) async throws -> T {
        let result = try await gateway.schedulingRequest(method: method, query: query, body: body, expectedViewer: viewerDID)
        guard (200..<300).contains(result.statusCode) else {
            let code = (try? JSONDecoder().decode(ErrorResponse.self, from: result.body))?.error ?? "Unavailable"
            throw SkejSchedulingError.from(code: code, status: result.statusCode)
        }
        do { return try JSONDecoder().decode(T.self, from: result.body) }
        catch { throw SkejSchedulingError.invalidResponse }
    }
}
