import CryptoKit
import Foundation
import ReadStateCore

/// Viewer-bound private history migration and its durable append-only outbox.
@MainActor
final class SpaceReadStateRuntime {
    private let xrpc: XRPCClient
    private let gateway: SocialWireGatewayClient
    private let client: PersonalSpaceClient
    private let viewer: String
    private let space: String
    private let verify: @MainActor @Sendable () async throws -> Void
    var cleanupPending: Bool { !client.pendingCleanupCollections.isDisjoint(with: [ReadStateChunk.collection, ReadStateManifest.collection]) }
    private var engine: ReadStateSpaceJournalEngine?
    private var bootstrapTask: Task<PDSReadStateStatus, Error>?

    init(xrpc: XRPCClient, gateway: SocialWireGatewayClient, client: PersonalSpaceClient, viewer: String, space: String,
         verify: @escaping @MainActor @Sendable () async throws -> Void) {
        self.xrpc = xrpc; self.gateway = gateway; self.client = client; self.viewer = viewer; self.space = space; self.verify = verify
    }

    private nonisolated static func record(_ record: RepoRecord<JSONValue>) throws -> ReadStateSpaceJournalRecord {
        guard let cid = record.cid else { throw ReadStateError.invalidReference }
        return .init(uri: record.uri, cid: cid, value: try JSONDecoder().decode(ReadStateJSONValue.self, from: JSONEncoder().encode(record.value)))
    }
    private func repository() -> ReadStateSpaceJournalTransport {
        .init(scope: .init(viewerDid: viewer, spaceUri: space), listRecords: { [self] collection, cursor in
            try await verify()
            let page = try await client.listRecords(collection: collection, cursor: cursor)
            try await verify()
            return try (records: page.records.map(Self.record), cursor: page.cursor)
        }, getRecord: { [self] collection, key in
            try await verify()
            let result = try await client.getRecord(collection: collection, rkey: key)
            try await verify()
            return try result.map(Self.record)
        }, createRecord: { [self] collection, key, value in
            try await verify()
            let native = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(value))
            let created = try await client.createRecord(collection: collection, rkey: key, record: native)
            try await verify()
            guard let cid = created.cid else { throw ReadStateError.invalidReference }
            return .init(uri: created.uri, cid: cid)
        })
    }
    private func confirm(importLegacyEntryMarks: Bool = false) async throws -> PDSReadStateStatus {
        try await verify()
        let snapshot = try await ReadStateSpaceJournal.load(repository())
        guard snapshot.baseline != nil else { throw ReadStateError.incompleteGeneration }
        var fields = ["delegationToken": JSONValue.string(try await client.delegationToken())]
        if importLegacyEntryMarks { fields["importLegacyEntryMarks"] = .bool(true) }
        let body = try JSONEncoder().encode(fields)
        let status: PDSReadStateStatus = try await gateway.pdsReadStateRequest("confirmSpaceReadState", body: body, expectedViewer: viewer)
        try await verify()
        guard status.authority == .pds, status.storage == "space", status.spaceUri == space, status.manifestCid == snapshot.digest, status.projectionReady else { throw ReadStateSyncFailure.projectionNotReady }
        return status
    }

    func bootstrap(status initial: PDSReadStateStatus, legacyEngine: ReadStateSyncEngine, importLegacyEntryMarks: Bool) async throws -> PDSReadStateStatus {
        if let bootstrapTask {
            let status = try await bootstrapTask.value
            return importLegacyEntryMarks ? try await confirm(importLegacyEntryMarks: true) : status
        }
        let task = Task { try await self.performBootstrap(status: initial, legacyEngine: legacyEngine, importLegacyEntryMarks: importLegacyEntryMarks) }
        bootstrapTask = task
        do { let result = try await task.value; bootstrapTask = nil; return result }
        catch { bootstrapTask = nil; throw error }
    }

    private func performBootstrap(status initial: PDSReadStateStatus, legacyEngine: ReadStateSyncEngine, importLegacyEntryMarks: Bool) async throws -> PDSReadStateStatus {
        try await verify()
        try await legacyEngine.beginSpaceMigration(spaceUri: space)
        if !importLegacyEntryMarks, client.loginMigrationComplete, initial.storage == "space", initial.spaceUri == space,
           initial.authority == .pds, initial.projectionReady, await legacyEngine.pendingCount == 0,
           try restoreVerifiedReceipt() {
            return initial
        }
        var frozenProjection: ReadStateProjection?
        let repository = repository()
        var loaded = try await ReadStateSpaceJournal.load(repository)
        if loaded.baseline == nil {
            let baseline: ReadStateSpaceJournalBaseline
            if initial.authority == .pds {
                let source = try await frozenPublicSource()
                let projection = try await sourceProjection(source)
                frozenProjection = projection
                guard let cid = source.cid, projection.allowsRepacking else { throw ReadStateError.invalidRecord }
                baseline = .init(operations: projection.operations, lastSequence: projection.lastSequence, sources: [.init(uri: source.uri, cid: cid)])
            } else {
                let body = try JSONEncoder().encode(["delegationToken": try await client.delegationToken()])
                let fenced: PDSReadStateStatus = try await gateway.pdsReadStateRequest("beginSpaceReadState", body: body, expectedViewer: viewer)
                var rows: [ReadStateLegacyRow] = [], cursor: String?, seen = Set<String>()
                repeat {
                    try await verify()
                    let request = ReadStateExportInput(cursor: cursor, expectedLegacyRevision: fenced.legacyRevision, limit: 500)
                    let page: PDSReadStateExportPage = try await gateway.pdsReadStateRequest("exportReadState", body: JSONEncoder().encode(request), expectedViewer: viewer)
                    guard page.legacyRevision == fenced.legacyRevision else { throw ReadStateSyncFailure.conflict }
                    rows += page.rows; guard rows.count <= 100_000 else { throw ReadStateError.sizeLimit }
                    cursor = page.cursor
                    if let cursor, !seen.insert(cursor).inserted { throw ReadStateError.invalidReference }
                } while cursor != nil
                let operations = try ReadStateMigrationPlanner.operations(rows: rows, migrationId: "space-\(fenced.legacyRevision)")
                baseline = .init(operations: operations, lastSequence: Int64(operations.count), sources: [])
            }
            try await verify()
            _ = try await ReadStateSpaceJournal.publishBaseline(repository, baseline: baseline)
            loaded = try await ReadStateSpaceJournal.load(repository)
        }
        guard loaded.baseline != nil else { throw ReadStateError.incompleteGeneration }
        let confirmed = try await confirm(importLegacyEntryMarks: importLegacyEntryMarks)
        if frozenProjection == nil, await legacyEngine.pendingCount > 0, initial.authority == .pds {
            frozenProjection = try await sourceProjection(frozenPublicSource())
        }
        let privateEngine = try engine ?? makeEngine()
        try await privateEngine.observe(maxLamport: loaded.maxLamport)
        let pending = try await legacyEngine.pendingSpaceTransfer(projection: frozenProjection)
        for job in pending {
            try await privateEngine.enqueue(job.operations, localOverlay: job.localOverlay)
            try await legacyEngine.acknowledgeSpaceTransfer(actionIds: Set(job.operations.map(\.actionId)))
        }
        engine = privateEngine
        // Preserve the full original protocol records privately before conditional public cleanup.
        _ = try await client.migrateCollection(collection: ReadStateChunk.collection)
        _ = try await client.migrateCollection(collection: ReadStateManifest.collection)
        return confirmed
    }

    private func outboxFile() throws -> URL {
        let hash = SHA256.hash(data: Data(viewer.utf8)).map { String(format: "%02x", $0) }.joined()
        let directory = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
            appropriateFor: nil, create: true).appending(path: "ReadStateSpaceOutbox")
        return directory.appending(path: hash + ".json")
    }
    private func makeEngine() throws -> ReadStateSpaceJournalEngine {
        try .init(file: outboxFile(), transport: repository(), confirm: { [self] in _ = try await self.confirm() })
    }
    func restoreVerifiedReceipt() throws -> Bool {
        guard FileManager.default.fileExists(atPath: try outboxFile().path) else { return false }
        if engine == nil { engine = try makeEngine() }
        return true
    }
    var hasDurableOutbox: Bool { engine != nil }

    private func sourceProjection(_ source: RepoRecord<JSONValue>) async throws -> ReadStateProjection {
        let manifest = try JSONDecoder().decode(ReadStateManifest.self, from: JSONEncoder().encode(source.value))
        let xrpc = xrpc, viewer = viewer, verify = verify, client = client
        return try await ReadStateGenerationLoader.loadRecords(manifest: manifest, viewerDid: viewer) { reference in
            try await verify()
            let key = String(reference.uri.split(separator: "/").last ?? "")
            if let record: RepoRecord<ReadStateJSONValue> = try await xrpc.readStateRecord(viewerDid: viewer, collection: ReadStateChunk.collection, rkey: key, cid: reference.cid) {
                try await verify(); return try JSONEncoder().encode(record.value)
            }
            guard let stored = try await client.getRecord(collection: ReadStateChunk.collection, rkey: key), stored.cid == reference.cid else { throw ReadStateError.incompleteGeneration }
            let data = try JSONEncoder().encode(stored.value)
            try ReadStateRecordCID.verify(json: data, cid: reference.cid)
            try await verify(); return data
        }
    }

    private func frozenPublicSource() async throws -> RepoRecord<JSONValue> {
        try await verify()
        let publicRecord: RepoRecord<JSONValue>? = try await xrpc.readStateRecord(viewerDid: viewer, collection: ReadStateManifest.collection, rkey: "self")
        let privateRecord = publicRecord == nil ? try await client.getRecord(collection: ReadStateManifest.collection, rkey: "self") : nil
        guard let current = publicRecord ?? privateRecord, let cid = current.cid, let fields = current.value.object else { throw ReadStateError.incompleteGeneration }
        if fields["version"] == .number(3) {
            guard fields["$type"]?.string == ReadStateManifest.collection, fields["spaceUri"]?.string == space,
                  let source = fields["source"] else { throw ReadStateError.invalidReference }
            let decoded = try JSONDecoder().decode(RepoRecord<JSONValue>.self, from: JSONEncoder().encode(source))
            guard decoded.uri == "at://\(viewer)/\(ReadStateManifest.collection)/self", let sourceCid = decoded.cid else { throw ReadStateError.invalidReference }
            try ReadStateRecordCID.verify(json: JSONEncoder().encode(decoded.value), cid: sourceCid)
            return decoded
        }
        let marker = JSONValue.object(["$type": .string(ReadStateManifest.collection), "version": .number(3), "spaceUri": .string(space),
            "source": .object(["uri": .string(current.uri), "cid": .string(cid), "value": current.value])])
        _ = try await xrpc.putReadStateRecord(viewerDid: viewer, collection: ReadStateManifest.collection, rkey: "self", record: marker, expectedCid: cid)
        guard let frozen: RepoRecord<JSONValue> = try await xrpc.readStateRecord(viewerDid: viewer, collection: ReadStateManifest.collection, rkey: "self"), frozen.value == marker else { throw ReadStateSyncFailure.conflict }
        try await verify(); return current
    }
    func enqueue(_ operations: [ReadStateOperation], localOverlay: [ReadStateOperation]?) async throws {
        try await verify(); guard let engine else { throw ReadStateSyncFailure.projectionNotReady }
        try await engine.enqueue(operations, localOverlay: localOverlay)
    }
    func flush() async throws { try await verify(); guard let engine else { throw ReadStateSyncFailure.projectionNotReady }; try await engine.flush() }
    var pendingCount: Int { get async { await engine?.pendingCount ?? 0 } }
    var pendingLocalOperations: [ReadStateOperation] { get async { await engine?.pendingLocalOperations ?? [] } }
    var retryAfter: Date? { get async { await engine?.retryAfter } }
}
