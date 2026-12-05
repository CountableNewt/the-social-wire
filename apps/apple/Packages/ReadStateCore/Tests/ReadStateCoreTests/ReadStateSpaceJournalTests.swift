import Foundation
import Testing
@testable import ReadStateCore

private actor JournalMemory {
  var records: [String: ReadStateSpaceJournalRecord]
  let scope: ReadStateSpaceJournalScope
  var collisions = false
  init(scope: ReadStateSpaceJournalScope, records: [ReadStateSpaceJournalRecord] = []) {
    self.scope = scope; self.records = Dictionary(uniqueKeysWithValues: records.map { ($0.uri, $0) })
  }
  func list(_ collection: String, _ cursor: String?) -> (records: [ReadStateSpaceJournalRecord], cursor: String?) {
    (records.values.filter { $0.uri.contains("/\(collection)/") }.sorted { $0.uri > $1.uri }, nil)
  }
  func get(_ collection: String, _ key: String) -> ReadStateSpaceJournalRecord? { records["\(scope.spaceUri)/\(scope.viewerDid)/\(collection)/\(key)"] }
  func create(_ collection: String, _ key: String, _ value: ReadStateJSONValue) throws -> ReadStateReference {
    let uri = "\(scope.spaceUri)/\(scope.viewerDid)/\(collection)/\(key)"
    guard records[uri] == nil else { throw ReadStateSyncFailure.conflict }
    let cid = try ReadStateSpaceJournal.cid(value); records[uri] = .init(uri: uri, cid: cid, value: value)
    return .init(uri: uri, cid: cid)
  }
  func remove(_ uri: String) { records.removeValue(forKey: uri) }
  nonisolated func transport() -> ReadStateSpaceJournalTransport {
    .init(scope: scope, listRecords: { await self.list($0, $1) }, getRecord: { await self.get($0, $1) }, createRecord: { try await self.create($0, $1, $2) })
  }
}

@Suite("Space Journal")
struct ReadStateSpaceJournalTests {
  struct Fixture: Decodable {
    let scope: ReadStateSpaceJournalScope
    let records: [ReadStateSpaceJournalRecord]
    let expected: Expected
    struct Expected: Decodable { let digest: String; let lastSequence: Int64; let maxLamport: Int64 }
  }
  func fixture() throws -> Fixture {
    var root = URL(fileURLWithPath: #filePath)
    for _ in 0..<7 { root.deleteLastPathComponent() }
    return try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: root.appendingPathComponent("packages/read-state/fixtures/space-journal.json")))
  }
  @Test("TypeScript and Go fixture has the same private digest and projected ordering")
  func pairedFixture() async throws {
    let fixture = try fixture(), memory = JournalMemory(scope: fixture.scope, records: fixture.records)
    let loaded = try await ReadStateSpaceJournal.load(memory.transport())
    #expect(loaded.digest == fixture.expected.digest)
    #expect(loaded.projection.lastSequence == fixture.expected.lastSequence)
    #expect(loaded.maxLamport == fixture.expected.maxLamport)
    #expect(loaded.baseline != nil)
    let plan = try ReadStateSpaceJournal.planBaseline(scope: fixture.scope, baseline: loaded.baseline!)
    let existing = fixture.records.first { $0.uri == plan.commit.uri }
    #expect(plan.commit == existing)
    for action in loaded.actions {
      let candidate = try ReadStateSpaceJournal.planAction(scope: fixture.scope, operations: action.operations, order: action.order)
      #expect(fixture.records.contains(candidate.commit))
      for shard in candidate.shards { #expect(fixture.records.contains(shard)) }
    }
  }
  @Test("Native input batching produces the same canonical action records")
  func canonicalInputBatches() throws {
    let scope = try fixture().scope
    let subjects = (0..<300).map { "at://article/\($0)" }
    let operation: ([String]) -> ReadStateOperation = { .init(actionId: "large", sequence: 1, state: .read,
      actedAt: "2026-12-04T10:00:00Z", subjectUris: $0) }
    let a = [operation(Array(subjects[..<128])), operation(Array(subjects[128..<256])), operation(Array(subjects[256...]))]
    let b = [operation(Array(subjects[..<256])), operation(Array(subjects[256...]))]
    let order = ReadStateSpaceJournalOrder(lamport: 1, deviceId: "00000000-0000-0000-0000-000000000001", counter: 1)
    let left = try ReadStateSpaceJournal.planAction(scope: scope, operations: a, order: order)
    let right = try ReadStateSpaceJournal.planAction(scope: scope, operations: b, order: order)
    #expect(left.commit == right.commit)
    #expect(left.shards == right.shards)
  }
  @Test("Missing committed shards reject the entire snapshot")
  func missingShard() async throws {
    let fixture = try fixture(), memory = JournalMemory(scope: fixture.scope, records: fixture.records)
    await memory.remove(fixture.records.first { $0.uri.contains("/app.thesocialwire.readStateJournalShard/") }!.uri)
    await #expect(throws: (any Error).self) { try await ReadStateSpaceJournal.load(memory.transport()) }
  }
  @Test("Immutable retries are idempotent and changed action payloads conflict")
  func appendRetry() async throws {
    let fixture = try fixture(), memory = JournalMemory(scope: fixture.scope)
    _ = try await ReadStateSpaceJournal.publishBaseline(memory.transport(), baseline: .init(operations: [], lastSequence: 0, sources: []))
    let operation = ReadStateOperation(actionId: "new-action", sequence: 1, state: .read, actedAt: "2026-12-04T10:00:00Z", subjectUris: ["at://article/new"])
    let order = ReadStateSpaceJournalOrder(lamport: 1, deviceId: "00000000-0000-0000-0000-000000000001", counter: 1)
    let first = try await ReadStateSpaceJournal.append(memory.transport(), operations: [operation], order: order)
    let retried = try await ReadStateSpaceJournal.append(memory.transport(), operations: [operation], order: order)
    #expect(first == retried)
    let changed = ReadStateOperation(actionId: "new-action", sequence: 1, state: .unread, actedAt: operation.actedAt, subjectUris: ["at://article/new"])
    await #expect(throws: (any Error).self) { try await ReadStateSpaceJournal.append(memory.transport(), operations: [changed], order: order) }
  }
}

private actor JournalConfirmation {
  var attempts = 0
  func confirm() throws { attempts += 1; if attempts == 1 { throw ReadStateSyncFailure.conflict } }
}

extension ReadStateSpaceJournalTests {
  @Test("Frozen V2 receipts retire only the authenticated prefix and preserve later jobs")
  func frozenPrefixTransfer() async throws {
    let viewer = "did:plc:alice", scope = try fixture().scope
    let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).appendingPathComponent("outbox.json")
    try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
    let first = ReadStateOperation(actionId: "first", sequence: 1, state: .read, actedAt: "2026-12-04T10:00:00Z", subjectUris: ["at://article/first"])
    let second = ReadStateOperation(actionId: "second", sequence: 1, state: .unread, actedAt: first.actedAt, subjectUris: ["at://article/second"])
    let hashes = try [first, second].map { try ReadStateSemanticCompactor.originalIntentHash(partsJSON: JSONEncoder().encode([$0])) }
    var state = ReadStateOutbox(viewerDid: viewer), v2 = try ReadStateOutboxV2State(viewerDid: viewer)
    let receipt = try v2.acknowledged.advancing(firstCounter: 1, intentHashes: [hashes[0]])
    v2.nextCounter = 3; state.v2 = v2
    state.jobs = [.init(id: "pending", operations: [first, second], expectedLegacyRevision: nil, publication: nil,
      v2Actions: [.init(actionId: "first", counter: 1, intentHash: hashes[0]), .init(actionId: "second", counter: 2, intentHash: hashes[1])])]
    try JSONEncoder().encode(state).write(to: file)
    let transport = ReadStateSyncTransport(readManifest: { nil }, loadProjection: { _ in throw ReadStateError.invalidRecord },
      putChunk: { _, _ in throw ReadStateError.invalidRecord }, putManifest: { _, _ in throw ReadStateError.invalidRecord }, confirm: { _, _ in })
    let engine = try ReadStateSyncEngine(viewerDid: viewer, file: file, transport: transport)
    try await engine.beginSpaceMigration(spaceUri: scope.spaceUri)
    let frozen = try ReadStateProjection(operations: [], lastSequence: 0, protocolVersion: 2, deviceReceipts: [receipt])
    let remaining = try await engine.pendingSpaceTransfer(projection: frozen)
    #expect(remaining.count == 1)
    #expect(remaining[0].operations == [second])
    await #expect(throws: (any Error).self) { try await engine.flush() }
    await #expect(throws: (any Error).self) { try await engine.enqueue([second]) }
    try await engine.acknowledgeSpaceTransfer(actionIds: ["second"])
    #expect(await engine.pendingCount == 0)
    let restarted = try ReadStateSyncEngine(viewerDid: viewer, file: file, transport: transport)
    await #expect(throws: (any Error).self) { try await restarted.enqueue([second]) }
  }

  @Test("An ambiguous private confirmation reuses durable identity after restart")
  func durableUnknownSuccess() async throws {
    let scope = try fixture().scope, memory = JournalMemory(scope: try fixture().scope), confirmation = JournalConfirmation()
    _ = try await ReadStateSpaceJournal.publishBaseline(memory.transport(), baseline: .init(operations: [], lastSequence: 0, sources: []))
    let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).appendingPathComponent("private.json")
    defer { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
    let operation = ReadStateOperation(actionId: "durable", sequence: 1, state: .read, actedAt: "2026-12-04T10:00:00Z", subjectUris: ["at://article/durable"])
    let engine = try ReadStateSpaceJournalEngine(file: file, transport: memory.transport(), confirm: { try await confirmation.confirm() })
    try await engine.observe(maxLamport: 5)
    try await engine.enqueue([operation])
    await #expect(throws: (any Error).self) { try await engine.flush() }
    #expect(await engine.pendingCount == 1)
    let restarted = try ReadStateSpaceJournalEngine(file: file, transport: memory.transport(), confirm: { try await confirmation.confirm() })
    try await restarted.flush(now: Date().addingTimeInterval(30))
    #expect(await restarted.pendingCount == 0)
    let loaded = try await ReadStateSpaceJournal.load(memory.transport())
    #expect(loaded.actions.count == 1)
    #expect(loaded.actions[0].order.lamport == 6)
    #expect(loaded.actions[0].order.counter == 1)
    #expect(loaded.projection.actionIds == ["durable"])
    #expect(loaded.baseline != nil && scope == memory.scope)
  }
}
