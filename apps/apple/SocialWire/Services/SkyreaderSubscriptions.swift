import Foundation
import ReadStateCore

enum SkyreaderFeedDestination: String, CaseIterable, Identifiable {
    case privateSpace = "Private"
    case publicRepo = "Public"
    var id: Self { self }
}

@MainActor
struct SkyreaderSubscriptions {
    nonisolated static let type = "app.skyreader.space.subscriptions"
    nonisolated static let collection = "app.skyreader.feed.subscription"
    nonisolated static let scope = "space:app.skyreader.space.subscriptions?skey=self&collection=app.skyreader.feed.subscription&action=read&action=create&action=update&action=delete&manage=create"

    let client: PersonalSpaceClient
    let grants: (String) -> Bool
    var space: String { "at:space/\(client.did)/\(Self.type)/self" }
    private var historicalSpace: String { "at:space/\(client.did)/\(PersonalSpaceClient.spaceType)/self" }

    nonisolated static func grants(_ scope: String?, action: String, did: String, spaceType: String = type) -> Bool {
        (scope ?? "").split(whereSeparator: \.isWhitespace).contains { token in
            let parts = token.split(separator: "?", maxSplits: 1)
            guard parts.first == Substring("space:" + spaceType) else { return false }
            var items: [URLQueryItem] = []
            if parts.count == 2 {
                guard let query = URLComponents(string: "https://scope.invalid/?" + parts[1]), query.fragment == nil, let parsed = query.queryItems else { return false }
                items = parsed
            }
            func values(_ key: String) -> [String] { items.filter { $0.name == key }.compactMap(\.value) }
            let authorities = values("authority"), keys = values("skey"), collections = values("collection")
            guard items.allSatisfy({ ["skey", "authority", "collection", "manage", "action"].contains($0.name) && $0.value?.isEmpty == false }),
                  authorities.isEmpty || authorities == ["self"] || authorities == [did] || authorities == ["*"],
                  keys.isEmpty || keys == ["self"] || keys == ["*"] else { return false }
            let actions = values("action"), management = values("manage")
            guard Set(actions).isSubset(of: ["read", "read_self", "create", "update", "delete"]),
                  Set(management).isSubset(of: ["create", "update", "delete"]) else { return false }
            if action == "manage" { return management.contains("create") }
            if action == "read" { return actions.isEmpty || actions.contains("read") }
            return (collections.isEmpty || collections.contains(collection) || collections.contains("*"))
                && (values("action").isEmpty || values("action").contains(action))
        }
    }

    nonisolated static func safeURL(_ raw: String) -> Bool {
        guard let url = URLComponents(string: raw), ["http", "https"].contains(url.scheme?.lowercased()),
              url.host?.isEmpty == false, url.user == nil, url.password == nil else { return false }
        let jwt = #"eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+"#
        let secret = #"token|passw(?:or)?d|secret|credential|signature|api.?key|access.?key|private.?key|^auth$|^key$|^sig$"#
        let caseInsensitive: String.CompareOptions = [.regularExpression, .caseInsensitive]
        if let fragment = url.fragment,
           fragment.range(of: secret, options: caseInsensitive) != nil || fragment.range(of: jwt, options: .regularExpression) != nil { return false }
        if url.path.range(of: #"/(token|private|secret|api[_-]?key|auth)/[^/]+"#, options: caseInsensitive) != nil ||
            url.path.range(of: #"/[a-f0-9]{32,}(?:[/.]|$)"#, options: caseInsensitive) != nil ||
            url.path.range(of: jwt, options: .regularExpression) != nil { return false }
        return !(url.queryItems ?? []).contains { item in
            item.name.range(of: secret, options: caseInsensitive) != nil || item.value?.range(of: jwt, options: .regularExpression) != nil
        }
    }

    func open(createIfMissing: Bool = false) async throws -> Bool {
        guard grants("read") else {
            if createIfMissing { throw Self.permissionError }
            return false
        }
        func check() async throws {
            let response = try await call("com.atproto.space.getSpace", query: ["space": space])
            guard response["space"]?.string == space,
                  response["policy"]?.object?["$type"]?.string == "com.atproto.personalspace.policy" else {
                throw SocialWireError.badResponse("Skyreader’s feed list must be private and owned by your account.")
            }
        }
        do { try await check() }
        catch let error as PersonalSpaceRequestError {
            if error.isMissing(["SpaceNotFound", "SpaceDeleted"]) {
                guard createIfMissing else { return false }
                guard grants("manage") else { throw Self.permissionError }
                do {
                    _ = try await call("com.atproto.space.createSpace", body: [
                        "spaceType": .string(Self.type), "skey": .string("self"),
                        "policy": .object(["$type": .string("com.atproto.personalspace.policy")]),
                    ])
                } catch let creation as PersonalSpaceRequestError where creation.code == "SpaceAlreadyExists" { }
                try await check()
            } else if !createIfMissing && error.isUnsupported {
                return false
            } else { throw error }
        }
        return true
    }

    static var permissionError: SocialWireError {
        .badResponse("Sign in again and allow access to your Skyreader feed list to use private subscriptions.")
    }

    private func call(_ method: String, query: [String: String] = [:], body: [String: JSONValue]? = nil) async throws -> [String: JSONValue] {
        do { return try await client.call(method, query: query, body: body) }
        catch var error as PersonalSpaceRequestError {
            error.skyreader = true
            throw error
        }
    }

    func publicRecords() async throws -> [RepoRecord<SkyreaderFeedSubscriptionRecord>] {
        var rows: [RepoRecord<SkyreaderFeedSubscriptionRecord>] = [], seen = Set<String>(), cursor: String?
        repeat {
            var query = ["repo": client.did, "collection": Self.collection, "limit": "100"]
            if let cursor { query["cursor"] = cursor }
            let result = try await call("com.atproto.repo.listRecords", query: query)
            let page = try JSONDecoder().decode(ListRecordsResponse<SkyreaderFeedSubscriptionRecord>.self,
                                                from: JSONEncoder().encode(result))
            for row in page.records {
                guard try recordSource(row.uri).space == nil, row.value.type == Self.collection else { throw SocialWireError.invalidATURI }
            }
            rows.append(contentsOf: page.records)
            cursor = page.cursor
            if let cursor, !cursor.isEmpty, !seen.insert(cursor).inserted { throw SocialWireError.badResponse("A Skyreader feed page repeated.") }
        } while cursor?.isEmpty == false
        return rows
    }

    func records() async throws -> [RepoRecord<JSONValue>] {
        guard try await open() else { return [] }
        var rows: [RepoRecord<JSONValue>] = [], cursor: String?, seen = Set<String>()
        repeat {
            var query = ["space": space, "repo": client.did, "collection": Self.collection, "limit": "100"]
            if let cursor { query["cursor"] = cursor }
            let page = try await call("com.atproto.space.listRecords", query: query)
            guard let values = page["records"]?.array, values.count <= 100,
                  page["cursor"] == nil || page["cursor"]?.string != nil else { throw SocialWireError.badResponse("Invalid Skyreader feed list.") }
            for value in values {
                guard var row = value.object, let key = row["rkey"]?.string,
                      row["collection"]?.string == Self.collection, PersonalSpaceClient.validRecordKey(key) else { throw SocialWireError.invalidATURI }
                let uri = "\(space)/\(client.did)/\(Self.collection)/\(key)"
                guard row["uri"] == nil || row["uri"]?.string == uri else { throw SocialWireError.invalidATURI }
                if row["value"] == nil {
                    row = try await call("com.atproto.space.getRecord", query: [
                        "space": space, "repo": client.did, "collection": Self.collection, "rkey": key
                    ])
                } else { row["uri"] = .string(uri) }
                rows.append(try client.checkedRecord(row, space: space, collection: Self.collection, rkey: key))
            }
            cursor = page["cursor"]?.string
            if let cursor, !cursor.isEmpty, !seen.insert(cursor).inserted { throw SocialWireError.badResponse("A Skyreader feed page repeated.") }
        } while cursor?.isEmpty == false
        return rows
    }

    func create(_ record: SkyreaderFeedSubscriptionRecord, destination: SkyreaderFeedDestination) async throws {
        guard let feed = record.feedUrl, Self.safeURL(feed), record.siteUrl.map(Self.safeURL) != false else {
            throw SocialWireError.badResponse("Use a public feed URL without credentials or a personal key.")
        }
        let value = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(record))
        let key = Self.newTID()
        var fields: [String: JSONValue] = ["repo": .string(client.did), "collection": .string(Self.collection),
                                          "rkey": .string(key), "record": value]
        if destination == .privateSpace {
            guard grants("create") else { throw Self.permissionError }
            _ = try await open(createIfMissing: true)
            fields["space"] = .string(space)
            var response = try await call("com.atproto.space.createRecord", body: fields)
            response["value"] = value
            _ = try client.checkedRecord(response, space: space, collection: Self.collection, rkey: key)
        } else {
            let response = try await call("com.atproto.repo.createRecord", body: fields)
            guard response["uri"]?.string == "at://\(client.did)/\(Self.collection)/\(key)",
                  response["cid"]?.string?.isEmpty == false else { throw SocialWireError.invalidATURI }
        }
    }

    enum Change {
        case delete, category(String?), customTitle(String?)
    }

    func change(uri: String, _ change: Change) async throws {
        let delete: Bool
        if case .delete = change { delete = true } else { delete = false }
        let source = try recordSource(uri)
        var fields: [String: JSONValue] = ["repo": .string(client.did), "collection": .string(Self.collection), "rkey": .string(source.key)]
        var get = ["repo": client.did, "collection": Self.collection, "rkey": source.key]
        let api = source.space == nil ? "com.atproto.repo." : "com.atproto.space."
        if let recordSpace = source.space {
            if recordSpace == space {
                guard grants(delete ? "delete" : "update"), try await open() else { throw Self.permissionError }
            }
            fields["space"] = .string(recordSpace)
            get["space"] = recordSpace
        }
        let row = try await call(api + "getRecord", query: get)
        guard row["uri"]?.string == uri, let cid = row["cid"]?.string, !cid.isEmpty,
              var value = row["value"]?.object, value["$type"]?.string == Self.collection else { throw SocialWireError.invalidATURI }
        if source.space == nil { fields["swapRecord"] = .string(cid) }
        if !delete {
            guard let feedURL = value["feedUrl"]?.string, Self.safeURL(feedURL),
                  value["siteUrl"]?.string.map(Self.safeURL) != false else {
                throw SocialWireError.badResponse("A feed containing credentials cannot be shared.")
            }
            switch change {
            case .category(let category): value["category"] = category.map(JSONValue.string)
            case .customTitle(let title): value["customTitle"] = title.map(JSONValue.string)
            case .delete: break
            }
            if value["updatedAt"] != nil { value["updatedAt"] = .string(DateFormatters.string()) }
            fields["record"] = .object(value)
        }
        _ = try await call(api + (delete ? "deleteRecord" : "putRecord"), body: fields)
    }

    static func selectedSource(_ selected: String?, from sources: [String]) throws -> String {
        if let selected, sources.contains(selected) { return selected }
        if selected == nil, sources.count == 1, let onlySource = sources.first { return onlySource }
        throw SocialWireError.badResponse("Refresh and choose the subscription record to change.")
    }

    private func recordSource(_ uri: String) throws -> (space: String?, key: String) {
        for candidate in [space, historicalSpace, nil] {
            let prefix = candidate.map { "\($0)/\(client.did)/\(Self.collection)/" } ?? "at://\(client.did)/\(Self.collection)/"
            if uri.hasPrefix(prefix) {
                let key = String(uri.dropFirst(prefix.count))
                guard PersonalSpaceClient.validRecordKey(key) else { break }
                return (candidate, key)
            }
        }
        throw SocialWireError.invalidATURI
    }

    private static func newTID() -> String {
        var value = UInt64(Date.now.timeIntervalSince1970 * 1_000_000) << 10 | UInt64.random(in: 0..<1024)
        let alphabet = Array("234567abcdefghijklmnopqrstuvwxyz")
        var digits = [Character](repeating: "2", count: 13)
        for index in digits.indices.reversed() { digits[index] = alphabet[Int(value & 31)]; value >>= 5 }
        return String(digits)
    }
}
