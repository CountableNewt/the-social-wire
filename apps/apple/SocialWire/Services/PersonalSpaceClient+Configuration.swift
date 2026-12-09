import Foundation

extension PersonalSpaceClient {
    private func rememberConfigurationPublicKeys(_ keys: Set<String>, for token: String) {
        configurationPublicKeysByToken[token] = keys
        configurationPublicKeyTokens.removeAll { $0 == token }
        configurationPublicKeyTokens.append(token)
        if configurationPublicKeyTokens.count > 32, let oldest = configurationPublicKeyTokens.first {
            configurationPublicKeyTokens.removeFirst()
            configurationPublicKeysByToken.removeValue(forKey: oldest)
        }
    }

    private func decodeConfigurationCursor(_ raw: String, prefix: String) -> (token: String?, cursor: String?) {
        let rest = String(raw.dropFirst(prefix.count))
        if rest.hasPrefix("t"), let colon = rest.firstIndex(of: ":"),
           rest[rest.index(after: rest.startIndex)..<colon].allSatisfy(\.isNumber) {
            let token = String(rest[..<colon])
            let cursor = String(rest[rest.index(after: colon)...])
            return (token, cursor.isEmpty ? nil : cursor)
        }
        return (nil, rest.isEmpty ? nil : rest)
    }

    /// Public rows take precedence at a shared key. Page through the public repo first, then
    /// include the private-only records that earlier releases moved out of the repo.
    func configurationPage<Value: Codable & Sendable>(collection: String, limit: Int, cursor: String?, reverse: Bool?) async throws -> ListRecordsResponse<Value> {
        let privatePrefix = "space:"
        let publicPrefix = "public:"
        if let cursor, cursor.hasPrefix(privatePrefix) {
            let decoded = decodeConfigurationCursor(cursor, prefix: privatePrefix)
            let publicKeys = decoded.token.flatMap { configurationPublicKeysByToken[$0] }
            let page = try await listRecords(collection: collection, cursor: decoded.cursor, limit: limit)
            var rows: [RepoRecord<Value>] = []
            for row in page.records {
                guard let key = row.uri.split(separator: "/").last.map(String.init) else { throw SocialWireError.invalidATURI }
                // Skyreader memberships use their full source URI for edits and removal.
                if collection != SkyreaderSubscriptions.collection {
                    if let publicKeys {
                        if publicKeys.contains(key) { continue }
                    } else if try await publicRecord(collection: collection, rkey: key) != nil {
                        continue
                    }
                }
                let value = try JSONDecoder().decode(Value.self, from: JSONEncoder().encode(row.value))
                rows.append(RepoRecord(uri: row.uri, cid: row.cid, value: value))
            }
            if let next = page.cursor {
                if let token = decoded.token, let publicKeys {
                    rememberConfigurationPublicKeys(publicKeys, for: token)
                    return ListRecordsResponse(records: rows, cursor: "\(privatePrefix)\(token):\(next)")
                }
                return ListRecordsResponse(records: rows, cursor: privatePrefix + next)
            }
            if let token = decoded.token {
                configurationPublicKeysByToken.removeValue(forKey: token)
                configurationPublicKeyTokens.removeAll { $0 == token }
            }
            return ListRecordsResponse(records: rows, cursor: nil)
        }
        let decoded = cursor.map { $0.hasPrefix(publicPrefix) ? decodeConfigurationCursor($0, prefix: publicPrefix) : (nil, $0) }
        let token: String
        if let existing = decoded?.token {
            token = existing
        } else {
            configurationNextTokenId += 1
            token = "t\(configurationNextTokenId)"
        }
        var publicKeys = decoded?.token.flatMap { configurationPublicKeysByToken[$0] } ?? Set<String>()
        var query = ["collection": collection, "repo": did, "limit": String(limit)]
        if let rawCursor = decoded?.cursor { query["cursor"] = rawCursor }
        if let reverse { query["reverse"] = String(reverse) }
        let result = try await call("com.atproto.repo.listRecords", query: query)
        let page = try JSONDecoder().decode(ListRecordsResponse<Value>.self, from: JSONEncoder().encode(result))
        for row in page.records {
            if let key = row.uri.split(separator: "/").last.map(String.init) {
                publicKeys.insert(key)
            }
        }
        if let next = page.cursor {
            rememberConfigurationPublicKeys(publicKeys, for: token)
            return ListRecordsResponse(records: page.records, cursor: "\(publicPrefix)\(token):\(next)")
        }
        if try await ensure() != nil {
            rememberConfigurationPublicKeys(publicKeys, for: token)
            return ListRecordsResponse(records: page.records, cursor: "\(privatePrefix)\(token):")
        }
        configurationPublicKeysByToken.removeValue(forKey: token)
        configurationPublicKeyTokens.removeAll { $0 == token }
        return ListRecordsResponse(records: page.records, cursor: nil)
    }
}
