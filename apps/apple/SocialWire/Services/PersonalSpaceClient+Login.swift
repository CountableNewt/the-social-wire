import Foundation

extension PersonalSpaceClient {
    static let actorCollection = "app.thesocialwire.actor"
    static let draftCollections = ["app.thesocialwire.articleDraftChunk", "app.thesocialwire.articleDraftRevision", "app.thesocialwire.articleDraftHead"]
    static let historicalMarks = ["app.thesocialwire.entryReadState", "com.thesocialwire.entryReadState"]
    static let journalCollections = ["app.thesocialwire.readStateJournalShard", "app.thesocialwire.readStateJournal"]
    static let migrationCollections = [PDSRecordService.preferences, PDSRecordService.legacyPreferences,
        "app.thesocialwire.readState", "app.thesocialwire.readStateChunk", "at.skej.schedule", "app.thesocialwire.scheduleRevision"]
        + draftCollections + journalCollections + historicalMarks

    static func includesMigrationRecord(collection: String, value: JSONValue?) throws -> Bool {
        guard let object = value?.object, object["$type"]?.string == collection else {
            throw SocialWireError.badResponse("Invalid Migration Inventory Record.")
        }
        if collection == "app.thesocialwire.scheduleRevision" {
            guard let target = object["collection"]?.string else { throw SocialWireError.badResponse("Invalid Schedule Revision.") }
            return target == "at.skej.schedule"
        }
        return true
    }

    func actorRecord() async throws -> RepoRecord<JSONValue>? {
        try await publicRecord(collection: Self.actorCollection, rkey: "self")
    }

    func publicRecord(collection: String, rkey: String) async throws -> RepoRecord<JSONValue>? {
        do {
            let row = try await call("com.atproto.repo.getRecord", query: ["repo": did, "collection": collection, "rkey": rkey])
            guard let value = row["value"], value.object?["$type"]?.string == collection,
                  row["uri"]?.string == "at://\(did)/\(collection)/\(rkey)", let cid = row["cid"]?.string, !cid.isEmpty else {
                throw SocialWireError.badResponse("Invalid Public Record.")
            }
            return RepoRecord(uri: "at://\(did)/\(collection)/\(rkey)", cid: cid, value: value)
        } catch let error as PersonalSpaceRequestError where error.isMissing(["RecordNotFound"]) { return nil }
    }

    /// Create-only for a missing singleton, CID-conditional updates for an existing record.
    @discardableResult
    func setActorCompletion(_ complete: Bool, previous: RepoRecord<JSONValue>?, commit: String? = nil) async throws -> Bool {
        let collection = Self.actorCollection
        var current = previous
        for _ in 0..<3 {
            if current?.value.object?["spacesMigrationCompleted"] == .bool(true) { return true }
            if current?.value.object?["spacesMigrationCompleted"] == .bool(complete) { return complete }
            var fields = current?.value.object ?? ["$type": .string(collection)]
            fields["spacesMigrationCompleted"] = .bool(complete)
            var body: [String: JSONValue] = ["repo": .string(did), "collection": .string(collection),
                "rkey": .string("self"), "record": .object(fields)]
            if let commit { body["swapCommit"] = .string(commit) }
            if let cid = current?.cid { body["swapRecord"] = .string(cid) }
            do {
                let result = try await call(current == nil ? "com.atproto.repo.createRecord" : "com.atproto.repo.putRecord", body: body)
                guard result["uri"]?.string == "at://\(did)/\(collection)/self", result["cid"]?.string?.isEmpty == false else {
                    throw SocialWireError.badResponse("Invalid Actor Write Receipt.")
                }
                return complete
            } catch let error as PersonalSpaceRequestError where ["InvalidSwap", "RecordAlreadyExists"].contains(error.code) {
                current = try await actorRecord()
                if commit != nil, current?.value.object?["spacesMigrationCompleted"] != .bool(true) {
                    throw SocialWireError.badResponse("Your Public Repository Changed During Verification. Retry Migration.")
                }
            }
        }
        throw SocialWireError.badResponse("Your Actor Record Changed. Retry Migration.")
    }

    func publicHead() async throws -> String {
        let tip = try await call("com.atproto.sync.getLatestCommit", query: ["did": did])
        guard let cid = tip["cid"]?.string, !cid.isEmpty else { throw SocialWireError.badResponse("Invalid Public Repository Revision.") }
        return cid
    }

    func containsScopedRecords(inSpace: Bool) async throws -> Bool {
        for collection in Self.migrationCollections {
            if try await containsRecords(collection: collection, inSpace: inSpace) { return true }
        }
        return false
    }

    func containsRecords(collection: String, inSpace: Bool) async throws -> Bool {
        var cursor: String?
        var seen = Set<String>()
        let limit = collection == "app.thesocialwire.scheduleRevision" ? 100 : 1
        repeat {
            if inSpace {
                let page = try await listRecords(collection: collection, cursor: cursor, limit: limit)
                for row in page.records where try Self.includesMigrationRecord(collection: collection, value: row.value) { return true }
                cursor = page.cursor
            } else {
                var query = ["repo": did, "collection": collection, "limit": String(limit)]
                if let cursor { query["cursor"] = cursor }
                let page = try await call("com.atproto.repo.listRecords", query: query)
                guard let rows = page["records"]?.array, rows.count <= limit, page["cursor"] == nil || page["cursor"]?.string != nil else {
                    throw SocialWireError.badResponse("Invalid Public Migration Inventory.")
                }
                for item in rows {
                    guard let row = item.object, let uri = row["uri"]?.string,
                          let key = uri.split(separator: "/").last, uri == "at://\(did)/\(collection)/\(key)",
                          row["cid"]?.string?.isEmpty == false else { throw SocialWireError.badResponse("Invalid Public Migration Record.") }
                    if try Self.includesMigrationRecord(collection: collection, value: row["value"]) { return true }
                }
                cursor = page["cursor"]?.string
            }
            if let cursor, cursor.isEmpty || !seen.insert(cursor).inserted { throw SocialWireError.badResponse("Migration Inventory Did Not Advance.") }
        } while cursor != nil
        return false
    }
}
