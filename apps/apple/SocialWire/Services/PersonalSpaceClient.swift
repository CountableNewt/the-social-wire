import CryptoKit
import Foundation

/// Personal records stay private after any failure on a Space-capable PDS.
@MainActor
final class PersonalSpaceClient {
    static let spaceType = "app.thesocialwire.personal"
    nonisolated static let scope = "space:app.thesocialwire.personal?manage=create"
    nonisolated static let schedulingScope = "space:app.thesocialwire.personal?collection=at.skej.schedule&collection=community.lexicon.calendar.event&collection=app.thesocialwire.scheduleRevision"
    nonisolated static let migrationScope = "space:app.thesocialwire.personal?collection=app.thesocialwire.articleDraftHead&collection=app.thesocialwire.articleDraftRevision&collection=app.thesocialwire.articleDraftChunk&collection=app.thesocialwire.entryReadState&collection=com.thesocialwire.entryReadState&collection=com.thesocialwire.preferences"
    nonisolated static let migrationCollectionsExplicit: Set<String> = ["app.thesocialwire.articleDraftHead", "app.thesocialwire.articleDraftRevision", "app.thesocialwire.articleDraftChunk", "app.thesocialwire.entryReadState", "com.thesocialwire.entryReadState", "com.thesocialwire.preferences"]
    nonisolated static let schedulingCollections: Set<String> = ["at.skej.schedule", "community.lexicon.calendar.event", "app.thesocialwire.scheduleRevision"]
    /// Requested with the full catalog but only required when podcast features are used,
    /// so older sessions keep working until the viewer opens Podcasts.
    nonisolated static let podcastScope = "space:app.thesocialwire.personal?collection=app.thesocialwire.podcast.subscription&collection=app.thesocialwire.podcast.progress&collection=app.thesocialwire.podcast.settings"
    nonisolated static let podcastCollections: Set<String> = ["app.thesocialwire.podcast.subscription", "app.thesocialwire.podcast.progress", "app.thesocialwire.podcast.settings"]
    nonisolated static let declaredCollections: Set<String> = [
        "app.thesocialwire.preferences",
        "com.thesocialwire.preferences",
        "app.thesocialwire.entryReadState",
        "com.thesocialwire.entryReadState",
        "app.thesocialwire.folder",
        "app.thesocialwire.publicationPrefs",
        "site.standard.graph.subscription",
        "app.thesocialwire.readStateJournal",
        "app.thesocialwire.readStateJournalShard",
        "app.skyreader.feed.subscription",
        "app.thesocialwire.migrationRecord",
        "app.thesocialwire.readState",
        "app.thesocialwire.readStateChunk",
        "app.thesocialwire.articleDraftHead",
        "app.thesocialwire.articleDraftRevision",
        "app.thesocialwire.articleDraftChunk",
        "at.skej.schedule",
        "community.lexicon.calendar.event",
        "app.thesocialwire.scheduleRevision",
        "app.thesocialwire.podcast.subscription",
        "app.thesocialwire.podcast.progress",
        "app.thesocialwire.podcast.settings",
    ]
    typealias Request = @MainActor (String, [String: String], Data?) async throws -> (Data, HTTPURLResponse)

    let did: String
    private let request: Request
    private(set) var loginMigrationComplete = false
    private var unsupported = false
    private var ready: String?
    private var opening: Task<String?, Error>?
    private(set) var pendingCleanupCollections = Set<String>()
    private var cleanedSingletons = Set<String>()
    private var migratedCollections = Set<String>()
    private var collectionMigrations: [String: Task<Void, Error>] = [:]
    private var migrations: [String: Task<RepoRecord<JSONValue>?, Error>] = [:]
    var configurationPublicKeysByToken: [String: Set<String>] = [:]
    var configurationPublicKeyTokens: [String] = []
    var preferencesMutation: Task<Bool, Error>?
    var configurationNextTokenId = 0

    init(did: String, request: @escaping Request) {
        self.did = did
        self.request = request
    }

    func ensure() async throws -> String? {
        if let ready { return ready }
        if unsupported { return try unsupportedSpace() }
        let task: Task<String?, Error>
        if let opening { task = opening }
        else {
            task = Task { try await self.open() }
            opening = task
        }
        do {
            ready = try await task.value
            unsupported = ready == nil
            opening = nil
            return try ready ?? unsupportedSpace()
        } catch {
            opening = nil
            throw error
        }
    }

    private func unsupportedSpace() throws -> String? {
        if loginMigrationComplete { throw SocialWireError.badResponse("Your Migrated Account Requires Access to Its Personal Space.") }
        return nil
    }

    private func open(createIfMissing: Bool = true) async throws -> String? {
        let space = "at:space/\(did)/\(Self.spaceType)/self"
        let result: [String: JSONValue]
        do {
            result = try await call("com.atproto.space.getSpace", query: ["space": space])
        } catch let error as PersonalSpaceRequestError {
            if error.isUnsupported { return nil }
            guard error.isMissing(["SpaceNotFound", "SpaceDeleted"]) else { throw error }
            guard createIfMissing else { return nil }
            do {
                _ = try await call("com.atproto.space.createSpace", body: [
                    "spaceType": .string(Self.spaceType), "skey": .string("self"),
                    "policy": .object(["$type": .string("com.atproto.personalspace.policy")]),
                ])
            } catch let creation as PersonalSpaceRequestError where creation.code == "SpaceAlreadyExists" {
                // A concurrent device may have created the singleton first.
            }
            result = try await call("com.atproto.space.getSpace", query: ["space": space])
        }
        guard result["space"]?.string == space,
              result["policy"]?.object?["$type"]?.string == "com.atproto.personalspace.policy" else {
            throw SocialWireError.badResponse("Personal Space Must Use The Account-Only Personal Policy.")
        }
        return space
    }

    /// `supported` is false only after a protocol MethodNotImplemented response.
    func getMigratedRecord(collection: String, rkey: String) async throws -> (supported: Bool, record: RepoRecord<JSONValue>?) {
        guard let space = try await ensure() else { return (false, nil) }
        let key = collection + "/" + rkey
        if loginMigrationComplete || cleanedSingletons.contains(key) || migratedCollections.contains(collection) {
            return (true, try await read(space: space, collection: collection, rkey: rkey))
        }
        let task: Task<RepoRecord<JSONValue>?, Error>
        if let pending = migrations[key] { task = pending }
        else {
            pendingCleanupCollections.remove(collection)
            task = Task { try await self.migrate(space: space, collection: collection, rkey: rkey) }
            migrations[key] = task
        }
        defer { migrations[key] = nil }
        let result = try await task.value
        if !pendingCleanupCollections.contains(collection) { cleanedSingletons.insert(key) }
        return (true, result)
    }

    private func migrate(space: String, collection: String, rkey: String) async throws -> RepoRecord<JSONValue>? {
        let existing = try await read(space: space, collection: collection, rkey: rkey)
        let legacy: [String: JSONValue]
        do {
            legacy = try await call("com.atproto.repo.getRecord", query: ["repo": did, "collection": collection, "rkey": rkey])
        } catch let error as PersonalSpaceRequestError where error.isMissing(["RecordNotFound"]) {
            return existing
        }
        return try await moveLegacyRecord(space: space, collection: collection, rkey: rkey, legacy: legacy, existing: existing)
    }

    /// Copy, verify, and conditionally remove public configuration. Only complete collections cache success.
    func migrateCollection(collection: String) async throws -> Bool {
        guard let space = try await ensure() else { return false }
        if loginMigrationComplete || migratedCollections.contains(collection) { return true }
        let task: Task<Void, Error>
        if let pending = collectionMigrations[collection] { task = pending }
        else {
            pendingCleanupCollections.remove(collection)
            task = Task { try await self.moveCollection(space: space, collection: collection) }
            collectionMigrations[collection] = task
        }
        defer { collectionMigrations[collection] = nil }
        try await task.value
        if !pendingCleanupCollections.contains(collection) { migratedCollections.insert(collection) }
        return true
    }

    private func moveCollection(space: String, collection: String) async throws {
        var cursor: String?
        var seen = Set<String>()
        var sourceRecords: [(rkey: String, record: [String: JSONValue])] = []
        repeat {
            var query = ["repo": did, "collection": collection, "limit": "100"]
            if let cursor { query["cursor"] = cursor }
            let page = try await call("com.atproto.repo.listRecords", query: query)
            guard let records = page["records"]?.array, records.count <= 100,
                  page["cursor"] == nil || page["cursor"]?.string != nil else {
                throw SocialWireError.badResponse("Invalid Legacy Configuration Page.")
            }
            for row in records {
                guard let legacy = row.object, let uri = legacy["uri"]?.string,
                      let rkey = uri.split(separator: "/").last.map(String.init), Self.validRecordKey(rkey),
                      uri == "at://\(did)/\(collection)/\(rkey)" else {
                    throw SocialWireError.badResponse("Invalid Legacy Configuration Record.")
                }
                if try Self.includesMigrationRecord(collection: collection, value: legacy["value"]) {
                    sourceRecords.append((rkey, legacy))
                }
            }
            cursor = page["cursor"]?.string
            if cursor?.isEmpty == true { cursor = nil }
            if let cursor, !seen.insert(cursor).inserted { throw SocialWireError.badResponse("Legacy Configuration Pagination Did Not Advance.") }
        } while cursor != nil
        for source in sourceRecords {
            let target = collection == PDSRecordService.legacyPreferences ? PDSRecordService.preferences : collection
            let targetKey = collection == PDSRecordService.legacyPreferences ? "self" : source.rkey
            let existing = try await read(space: space, collection: target, rkey: targetKey)
            _ = try await moveLegacyRecord(space: space, collection: collection, rkey: source.rkey, legacy: source.record, existing: existing)
        }
    }

    private func moveLegacyRecord(space: String, collection: String, rkey: String,
                                  legacy: [String: JSONValue], existing: RepoRecord<JSONValue>?) async throws -> RepoRecord<JSONValue>? {
        guard let uri = legacy["uri"]?.string, uri == "at://\(did)/\(collection)/\(rkey)",
              let cid = legacy["cid"]?.string, Self.validRecordKey(cid),
              let value = legacy["value"], value.object?["$type"]?.string == collection else {
            throw SocialWireError.badResponse("Invalid Legacy Personal Record.")
        }
        let target = collection == PDSRecordService.legacyPreferences ? PDSRecordService.preferences : collection
        let targetKey = collection == PDSRecordService.legacyPreferences ? "self" : rkey
        var targetValue = value
        if target != collection, var object = value.object {
            object["$type"] = .string(target)
            targetValue = .object(object)
        }
        if existing == nil {
            let targetURI = "at://\(did)/\(target)/\(targetKey)"
            let deletionKey = Self.hash("delete\n" + targetURI)
            if let deletion = try await read(space: space, collection: "app.thesocialwire.migrationRecord", rkey: deletionKey) {
                guard let marker = deletion.value.object, marker["deleted"] == .bool(true),
                      marker["source"]?.object?["uri"]?.string == targetURI,
                      let deletedCID = marker["source"]?.object?["cid"]?.string, Self.validRecordKey(deletedCID),
                      marker["value"]?.object?["$type"]?.string == target else {
                    throw SocialWireError.badResponse("Invalid Personal Configuration Deletion Marker.")
                }
                // Preserve any legacy edit, but never resurrect configuration explicitly deleted in the Space.
                try await archiveLegacy(space: space, uri: uri, cid: cid, value: value)
                try await cleanupPublicRecord(collection: collection, rkey: rkey, cid: cid)
                return nil
            }
        }
        var destination = existing
        var created = false
        if destination == nil {
            do {
                _ = try await call("com.atproto.space.createRecord", body: [
                    "space": .string(space), "repo": .string(did), "collection": .string(target),
                    "rkey": .string(targetKey), "record": targetValue,
                ])
                created = true
            } catch let error as PersonalSpaceRequestError where error.code == "RecordAlreadyExists" {
                // A concurrent private writer wins; preserve the legacy value separately below.
            }
            destination = try await read(space: space, collection: target, rkey: targetKey)
        }
        guard let destination, !created || destination.value == targetValue else {
            throw SocialWireError.badResponse("Personal Space Migration Could Not Be Verified.")
        }
        if destination.value != targetValue {
            try await archiveLegacy(space: space, uri: uri, cid: cid, value: value)
        }
        try await cleanupPublicRecord(collection: collection, rkey: rkey, cid: cid)
        return destination
    }

    private static func hash(_ text: String) -> String {
        SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    private func archiveLegacy(space: String, uri: String, cid: String, value: JSONValue) async throws {
        let collection = "app.thesocialwire.migrationRecord"
        let key = Self.hash(uri + "\n" + cid)
        let archive: JSONValue = .object([
            "$type": .string(collection), "source": .object(["uri": .string(uri), "cid": .string(cid)]), "value": value,
        ])
        do { _ = try await createRecord(collection: collection, rkey: key, record: archive) }
        catch let error as PersonalSpaceRequestError where error.code == "RecordAlreadyExists" { }
        guard let verified = try await read(space: space, collection: collection, rkey: key), verified.value == archive else {
            throw SocialWireError.badResponse("Legacy Configuration Archive Could Not Be Verified.")
        }
    }

    private func cleanupPublicRecord(collection: String, rkey: String, cid: String) async throws {
        do {
            _ = try await call("com.atproto.repo.deleteRecord", body: [
                "repo": .string(did), "collection": .string(collection), "rkey": .string(rkey), "swapRecord": .string(cid),
            ])
        } catch let error as PersonalSpaceRequestError where error.isMissing(["RecordNotFound"]) { }
        catch let error as PersonalSpaceRequestError where error.status == 403 && error.code == "CleanupPermissionRequired" {
            pendingCleanupCollections.insert(collection)
        }
    }

    static func validRecordKey(_ rkey: String) -> Bool {
        (1...512).contains(rkey.utf8.count) && rkey != "." && rkey != ".." && rkey.utf8.allSatisfy { byte in
            (65...90).contains(byte) || (97...122).contains(byte) || (48...57).contains(byte)
                || [46, 95, 126, 58, 45].contains(byte)
        }
    }

    func getRecord(collection: String, rkey: String) async throws -> RepoRecord<JSONValue>? {
        let space = try await requireSpace()
        return try await read(space: space, collection: collection, rkey: rkey)
    }

    private func read(space: String, collection: String, rkey: String) async throws -> RepoRecord<JSONValue>? {
        do {
            let response = try await call("com.atproto.space.getRecord", query: ["space": space, "repo": did, "collection": collection, "rkey": rkey])
            return try checkedRecord(response, space: space, collection: collection, rkey: rkey)
        } catch let error as PersonalSpaceRequestError where error.isMissing(["RecordNotFound", "RepoNotFound"]) {
            return nil
        }
    }

    func putRecord(collection: String, rkey: String, record: JSONValue) async throws -> Bool {
        guard let space = try await ensure() else { return false }
        guard record.object?["$type"]?.string == collection else { throw SocialWireError.badResponse("Invalid Personal Record Type.") }
        let response = try await call("com.atproto.space.putRecord", body: [
            "space": .string(space), "repo": .string(did), "collection": .string(collection),
            "rkey": .string(rkey), "record": record,
        ])
        var envelope = response
        envelope["value"] = record
        _ = try checkedRecord(envelope, space: space, collection: collection, rkey: rkey)
        return true
    }

    func createRecord(collection: String, rkey: String, record: JSONValue) async throws -> RepoRecord<JSONValue> {
        let space = try await requireSpace()
        guard record.object?["$type"]?.string == collection else { throw SocialWireError.badResponse("Invalid Personal Record Type.") }
        var response = try await call("com.atproto.space.createRecord", body: [
            "space": .string(space), "repo": .string(did), "collection": .string(collection),
            "rkey": .string(rkey), "record": record,
        ])
        response["value"] = record
        return try checkedRecord(response, space: space, collection: collection, rkey: rkey)
    }

    func listRecords(collection: String, cursor: String? = nil, limit: Int = 100) async throws -> (records: [RepoRecord<JSONValue>], cursor: String?) {
        let space = try await requireSpace()
        var query = ["space": space, "repo": did, "collection": collection, "limit": String(limit)]
        if let cursor { query["cursor"] = cursor }
        let response: [String: JSONValue]
        do {
            response = try await call("com.atproto.space.listRecords", query: query)
        } catch let error as PersonalSpaceRequestError where cursor == nil && error.isMissing(["RepoNotFound"]) {
            return ([], nil)
        }
        guard let items = response["records"]?.array, items.count <= limit,
              response["cursor"] == nil || response["cursor"]?.string != nil else {
            throw SocialWireError.badResponse("Invalid Personal Space Page.")
        }
        let records = try items.map { item -> RepoRecord<JSONValue> in
            guard var object = item.object, object["collection"]?.string == collection,
                  let rkey = object["rkey"]?.string,
                  (1...512).contains(rkey.utf8.count), rkey != ".", rkey != "..",
                  rkey.utf8.allSatisfy({ byte in
                      (65...90).contains(byte) || (97...122).contains(byte) || (48...57).contains(byte)
                          || [46, 95, 126, 58, 45].contains(byte)
                  }) else { throw SocialWireError.badResponse("Invalid Personal Space Record Key.") }
            let expectedURI = "\(space)/\(did)/\(collection)/\(rkey)"
            guard object["uri"] == nil || object["uri"]?.string == expectedURI else {
                throw SocialWireError.badResponse("Invalid Personal Space Record Owner.")
            }
            object["uri"] = .string(expectedURI)
            return try checkedRecord(object, space: space, collection: collection, rkey: rkey)
        }
        let nextCursor = response["cursor"]?.string
        return (records, nextCursor?.isEmpty == false ? nextCursor : nil)
    }

    func deleteRecord(collection: String, rkey: String) async throws {
        let space = try await requireSpace()
        if XRPCClient.privateConfigurationCollections.contains(collection),
           let current = try await read(space: space, collection: collection, rkey: rkey), let currentCID = current.cid {
            let uri = "at://\(did)/\(collection)/\(rkey)"
            let markerCollection = "app.thesocialwire.migrationRecord"
            let key = Self.hash("delete\n" + uri)
            let marker: JSONValue = .object([
                "$type": .string(markerCollection),
                "source": .object(["uri": .string(uri), "cid": .string(currentCID)]),
                "value": current.value, "deleted": .bool(true),
            ])
            _ = try await putRecord(collection: markerCollection, rkey: key, record: marker)
            guard let verified = try await read(space: space, collection: markerCollection, rkey: key), verified.value == marker else {
                throw SocialWireError.badResponse("Personal Configuration Deletion Could Not Be Verified.")
            }
        }
        _ = try await call("com.atproto.space.deleteRecord", body: [
            "space": .string(space), "repo": .string(did), "collection": .string(collection), "rkey": .string(rkey),
        ])
        cleanedSingletons.remove(collection + "/" + rkey)
    }

    func delegationToken() async throws -> String {
        try await issueDelegation(for: requireSpace())
    }

    func existingDelegationToken() async throws -> String? {
        if unsupported { return nil }
        if let ready { return try await issueDelegation(for: ready) }
        guard let space = try await open(createIfMissing: false) else { return nil }
        return try await issueDelegation(for: space)
    }

    private func issueDelegation(for space: String) async throws -> String {
        let result = try await call("com.atproto.space.getDelegationToken", query: ["space": space])
        guard let token = result["token"]?.string, !token.isEmpty, token.utf8.count <= 32_768 else {
            throw SocialWireError.badResponse("Invalid Personal Space Delegation Token.")
        }
        return token
    }

    private func requireSpace() async throws -> String {
        guard let space = try await ensure() else { throw SocialWireError.badResponse("This PDS Does Not Support Personal Spaces.") }
        return space
    }

    func checkedRecord(_ object: [String: JSONValue], space: String, collection: String, rkey: String) throws -> RepoRecord<JSONValue> {
        guard let uri = object["uri"]?.string, uri == "\(space)/\(did)/\(collection)/\(rkey)",
              let cid = object["cid"]?.string, !cid.isEmpty,
              let value = object["value"], value.object?["$type"]?.string == collection else {
            throw SocialWireError.badResponse("Invalid Personal Space Record.")
        }
        return RepoRecord(uri: uri, cid: cid, value: value)
    }

    func acceptLoginMigration() {
        loginMigrationComplete = true
    }

    func retryPublicCleanup(collection: String) {
        migratedCollections.remove(collection)
    }

    func call(_ method: String, query: [String: String] = [:], body: [String: JSONValue]? = nil) async throws -> [String: JSONValue] {
        let data = try body.map { try JSONEncoder().encode($0) }
        let (responseData, response) = try await request(method, query, data)
        if !(200..<300).contains(response.statusCode) {
            let envelope = try? JSONDecoder().decode([String: JSONValue].self, from: responseData)
            throw PersonalSpaceRequestError(status: response.statusCode, code: envelope?["error"]?.string ?? "UnknownError", message: envelope?["message"]?.string)
        }
        if responseData.isEmpty, method.hasSuffix(".deleteRecord") { return [:] }
        return try JSONDecoder().decode([String: JSONValue].self, from: responseData)
    }
}
