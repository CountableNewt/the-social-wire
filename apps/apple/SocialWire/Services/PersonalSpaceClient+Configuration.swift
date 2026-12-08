import Foundation

extension PersonalSpaceClient {
    /// Public rows take precedence at a shared key. Page through the public repo first, then
    /// include the private-only records that earlier releases moved out of the repo.
    func configurationPage<Value: Codable & Sendable>(collection: String, limit: Int, cursor: String?, reverse: Bool?) async throws -> ListRecordsResponse<Value> {
        let prefix = "space:"
        if let cursor, cursor.hasPrefix(prefix) {
            let privateCursor = String(cursor.dropFirst(prefix.count))
            let page = try await listRecords(collection: collection, cursor: privateCursor.isEmpty ? nil : privateCursor, limit: limit)
            var rows: [RepoRecord<Value>] = []
            for row in page.records {
                guard let key = row.uri.split(separator: "/").last.map(String.init) else { throw SocialWireError.invalidATURI }
                // Skyreader memberships use their full source URI for edits and removal.
                if collection != SkyreaderSubscriptions.collection, try await publicRecord(collection: collection, rkey: key) != nil { continue }
                let value = try JSONDecoder().decode(Value.self, from: JSONEncoder().encode(row.value))
                rows.append(RepoRecord(uri: row.uri, cid: row.cid, value: value))
            }
            return ListRecordsResponse(records: rows, cursor: page.cursor.map { prefix + $0 })
        }
        var query = ["collection": collection, "repo": did, "limit": String(limit)]
        if let cursor { query["cursor"] = cursor.hasPrefix("public:") ? String(cursor.dropFirst("public:".count)) : cursor }
        if let reverse { query["reverse"] = String(reverse) }
        let result = try await call("com.atproto.repo.listRecords", query: query)
        let page = try JSONDecoder().decode(ListRecordsResponse<Value>.self, from: JSONEncoder().encode(result))
        if let cursor = page.cursor { return ListRecordsResponse(records: page.records, cursor: "public:" + cursor) }
        return ListRecordsResponse(records: page.records, cursor: try await ensure() != nil ? prefix : nil)
    }
}
