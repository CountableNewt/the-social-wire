import Foundation

extension ReadStateSpaceJournal {
  static func createImmutable(_ repository: ReadStateSpaceJournalTransport, _ record: ReadStateSpaceJournalRecord) async throws -> ReadStateReference {
    let key = String(record.uri.split(separator: "/").last ?? ""), fields = try object(record.value), collection = try string(fields["$type"])
    if let current = try await repository.getRecord(collection, key) {
      try verify(current, scope: repository.scope, collection: collection, key: key)
      guard current.cid == record.cid else { throw ReadStateSyncFailure.conflict }; return .init(uri: record.uri, cid: record.cid)
    }
    let reference: ReadStateReference
    do { reference = try await repository.createRecord(collection, key, record.value) }
    catch {
      guard let recovered = try await repository.getRecord(collection, key) else { throw error }
      try verify(recovered, scope: repository.scope, collection: collection, key: key)
      guard recovered.cid == record.cid else { throw ReadStateSyncFailure.conflict }; return .init(uri: record.uri, cid: record.cid)
    }
    guard reference.uri == record.uri, reference.cid == record.cid else { throw ReadStateError.invalidReference }; return reference
  }
  static func upload(_ repository: ReadStateSpaceJournalTransport, _ plan: Plan) async throws -> ReadStateReference {
    for shard in plan.shards { try Task.checkCancellation(); _ = try await createImmutable(repository, shard) }
    try Task.checkCancellation(); return try await createImmutable(repository, plan.commit)
  }
  public static func publishBaseline(_ repository: ReadStateSpaceJournalTransport, baseline: ReadStateSpaceJournalBaseline) async throws -> ReadStateReference {
    try await upload(repository, planBaseline(scope: repository.scope, baseline: baseline))
  }
  public static func append(_ repository: ReadStateSpaceJournalTransport, operations: [ReadStateOperation], order: ReadStateSpaceJournalOrder) async throws -> ReadStateReference {
    let plan = try planAction(scope: repository.scope, operations: operations, order: order), loaded = try await load(repository)
    guard let baseline = loaded.baseline, let actionId = operations.first?.actionId else { throw ReadStateError.incompleteGeneration }
    if loaded.actions.contains(where: { $0.operations.first?.actionId == actionId }) { return try await createImmutable(repository, plan.commit) }
    guard !baseline.operations.contains(where: { $0.actionId == actionId }) else { throw ReadStateSyncFailure.conflict }
    for action in loaded.actions where action.order.deviceId == order.deviceId {
      guard action.order.counter != order.counter, action.order.lamport != order.lamport,
        (action.order.counter < order.counter) == (action.order.lamport < order.lamport) else { throw ReadStateError.conflictingSequence }
    }
    guard loaded.recordCount + plan.shards.count + 1 <= maxRecords,
      try loaded.recordBytes + (plan.shards + [plan.commit]).reduce(0, { try $0 + encoded($1.value).count }) <= maxBytes else { throw ReadStateError.sizeLimit }
    return try await upload(repository, plan)
  }
}
