import Foundation

@MainActor
struct MacStreamPublisher {
    let xrpc: XRPCClient
    let viewer: String
    private let collection = MacStreamAnnouncement.collection

    func history() async throws -> [MacStreamAnnouncement] {
        var streams = [MacStreamAnnouncement]()
        var cursors = Set<String>()
        var query = ["repo": viewer, "collection": collection, "limit": "100"]
        repeat {
            let data = try await xrpc.socialPDSGetData(method: "com.atproto.repo.listRecords", query: query, expectedViewer: viewer)
            let page = try JSONDecoder().decode(ListRecordsResponse<[String: JSONValue]>.self, from: data)
            streams += try page.records.map { try MacStreamAnnouncement($0, viewer: viewer) }
            guard let cursor = page.cursor, !cursor.isEmpty else { break }
            guard cursors.insert(cursor).inserted else { throw SocialWireError.badResponse("Repeated livestream cursor.") }
            query["cursor"] = cursor
        } while true
        return streams.sorted { $0.created > $1.created }
    }

    func publish(_ value: [String: JSONValue], existing: MacStreamAnnouncement?) async throws -> MacStreamAnnouncement {
        let key = existing?.key ?? LiveRecordKey.make(operationID: UUID().uuidString, createdAt: Date())
        // Read the head before checking the active announcement so a concurrent start invalidates this commit.
        let head = try await xrpc.socialPDSGetData(method: "com.atproto.sync.getLatestCommit",
                                                  query: ["did": viewer], expectedViewer: viewer)
        guard let commit = try JSONDecoder().decode([String: JSONValue].self, from: head)["cid"]?.string, !commit.isEmpty else {
            throw SocialWireError.badResponse("Missing repository commit.")
        }
        let current = try await history()
        if let existing {
            guard !existing.ended, current.first(where: { $0.key == key })?.cid == existing.cid else {
                throw SocialWireError.badResponse("This announcement changed. Refresh before saving.")
            }
        } else if current.contains(where: { !$0.ended }) {
            throw SocialWireError.badResponse("End your current announcement before starting another.")
        }
        let action = existing == nil ? "create" : "update"
        let body: [String: JSONValue] = [
            "repo": .string(viewer), "swapCommit": .string(commit),
            "writes": .array([.object(["$type": .string("com.atproto.repo.applyWrites#\(action)"),
                                       "collection": .string(collection), "rkey": .string(key), "value": .object(value)])])
        ]
        var failure: Error?
        do {
            _ = try await xrpc.socialPDSPostData(method: "com.atproto.repo.applyWrites",
                                                body: JSONEncoder().encode(body), expectedViewer: viewer)
        } catch { failure = error }
        // A lost response can still mean a successful write. Never blindly retry a public announcement.
        let result: RepoRecord<[String: JSONValue]>? = try await xrpc.authorizedRepoGetRecord(
            collection: collection, rkey: key, expectedViewer: viewer)
        guard let result, result.value == value, result.uri == "at://\(viewer)/\(collection)/\(key)" else {
            throw failure ?? SocialWireError.badResponse("Couldn’t verify this announcement. Refresh before trying again.")
        }
        return try MacStreamAnnouncement(result, viewer: viewer)
    }
}
