import Foundation

extension ReadStateSpaceJournal {
  public static func load(_ repository: ReadStateSpaceJournalTransport) async throws -> ReadStateSpaceJournalSnapshot {
    let scope = repository.scope; try validate(scope)
    var commits: [ReadStateSpaceJournalRecord] = [], seen = Set<String>(), cursors = Set<String>()
    var cursor: String?, recordCount = 0, recordBytes = 0, pageCount = 0
    let started = ContinuousClock.now
    func bound(_ record: ReadStateSpaceJournalRecord) throws {
      recordCount += 1; recordBytes += try encoded(record.value).count
      guard recordCount <= maxRecords, recordBytes <= maxBytes, started.duration(to: .now) < .seconds(30) else { throw ReadStateError.sizeLimit }
    }
    repeat {
      try Task.checkCancellation(); pageCount += 1
      guard pageCount <= maxRecords, started.duration(to: .now) < .seconds(30) else { throw ReadStateError.sizeLimit }
      let page = try await repository.listRecords(collection, cursor)
      for record in page.records {
        guard seen.insert(record.uri).inserted else { throw ReadStateError.invalidReference }; try bound(record)
        let key = String(record.uri.split(separator: "/").last ?? "")
        try verify(record, scope: scope, collection: collection, key: key)
        let fields = try object(record.value), kind = try string(fields["kind"])
        try known(fields, ["$type", "version", "scope", "kind", "payloadHash", "shards", "itemCount"] + (kind == "action" ? ["actionId", "order"] : ["lastSequence", "sources"]))
        guard try string(fields["$type"]) == collection, ["action", "baseline"].contains(kind) else { throw ReadStateError.invalidRecord }
        try sameScope(fields, scope)
        let count = try integer(fields["itemCount"]), hash = try string(fields["payloadHash"]), refs = try references(fields["shards"])
        guard count <= 1_000_000, hash.utf8.count <= 256, Set(refs.map(\.uri)).count == refs.count else { throw ReadStateError.invalidRecord }
        if kind == "action" {
          let actionId = try string(fields["actionId"])
          guard !actionId.isEmpty, actionId.utf8.count <= 128, count > 0, !refs.isEmpty, key == (try actionKey(scope: scope, actionId: actionId)), let raw = fields["order"] else { throw ReadStateError.invalidReference }
          try known(object(raw), ["lamport", "deviceId", "counter"])
          try validate(JSONDecoder().decode(ReadStateSpaceJournalOrder.self, from: encoded(raw)))
        } else {
          guard key == "baseline" else { throw ReadStateError.invalidReference }
          _ = try integer(fields["lastSequence"])
          guard try references(fields["sources"]).allSatisfy({ $0.uri.hasPrefix("at://\(scope.viewerDid)/") }) else { throw ReadStateError.invalidReference }
        }
        commits.append(record)
      }
      cursor = page.cursor
      if let cursor { guard !cursor.isEmpty, cursor.utf8.count <= 4096, cursors.insert(cursor).inserted else { throw ReadStateError.invalidReference } }
    } while cursor != nil

    var baseline: ReadStateSpaceJournalBaseline?, actions: [ReadStateSpaceJournalSnapshot.Action] = []
    for record in commits {
      let fields = try object(record.value), kind = try string(fields["kind"]), owner = String(record.uri.split(separator: "/").last ?? "")
      let refs = try references(fields["shards"]); var operations: [ReadStateOperation] = []
      for (index, ref) in refs.enumerated() {
        let key = "\(owner)-\(index)"
        guard ref.uri == (try uri(scope, shardCollection, key)) else { throw ReadStateError.invalidReference }
        guard let shard = try await repository.getRecord(shardCollection, key) else { throw ReadStateError.incompleteGeneration }
        try bound(shard); try verify(shard, scope: scope, collection: shardCollection, key: key, expected: ref.cid)
        let value = try object(shard.value)
        try known(value, ["$type", "version", "scope", "ownerKey", "index", "kind", kind == "action" ? "parts" : "operations"])
        try sameScope(value, scope)
        guard try string(value["$type"]) == shardCollection, try string(value["ownerKey"]) == owner,
          try integer(value["index"]) == index, try string(value["kind"]) == kind else { throw ReadStateError.invalidRecord }
        let parts = try array(value[kind == "action" ? "parts" : "operations"])
        guard !parts.isEmpty, parts.count <= 128 else { throw ReadStateError.invalidRecord }
        operations += try parts.map { try decodeOperation($0, sequence: kind == "action" ? 1 : nil) }
      }
      let count = try integer(fields["itemCount"]), hash = try string(fields["payloadHash"])
      if kind == "baseline" {
        guard baseline == nil, operations.count == count else { throw ReadStateError.invalidRecord }
        let candidate = try canonicalBaseline(.init(operations: operations, lastSequence: integer(fields["lastSequence"]), sources: references(fields["sources"])))
        guard try cid(json(candidate)) == hash else { throw ReadStateError.invalidReference }; baseline = candidate
      } else {
        let actionId = try string(fields["actionId"])
        guard !operations.isEmpty, operations.allSatisfy({ $0.actionId == actionId }),
          operations.reduce(0, { $0 + ($1.subjectUris?.count ?? $1.boundaries?.count ?? 0) }) == count,
          try ReadStateSemanticCompactor.originalIntentHash(partsJSON: JSONEncoder().encode(operations)) == hash,
          let order = fields["order"] else { throw ReadStateError.invalidRecord }
        _ = try canonicalActionParts(operations)
        actions.append(.init(operations: operations, order: try JSONDecoder().decode(ReadStateSpaceJournalOrder.self, from: encoded(order))))
      }
    }
    guard actions.isEmpty || baseline != nil else { throw ReadStateError.incompleteGeneration }
    actions.sort { compare($0.order, $1.order) }
    var devices: [String: ReadStateSpaceJournalOrder] = [:], operations = baseline?.operations ?? []
    let baselineIds = Set(operations.map(\.actionId)); var lastSequence = baseline?.lastSequence ?? 0, maxLamport: Int64 = 0
    for action in actions {
      guard !baselineIds.contains(action.operations[0].actionId) else { throw ReadStateError.conflictingSequence }
      if let previous = devices[action.order.deviceId] {
        guard previous.counter < action.order.counter, previous.lamport < action.order.lamport else { throw ReadStateError.conflictingSequence }
      }
      devices[action.order.deviceId] = action.order; maxLamport = max(maxLamport, action.order.lamport)
      guard lastSequence < ReadStateValidation.maximumSequence else { throw ReadStateError.sizeLimit }; lastSequence += 1
      for part in action.operations {
        var fields = try object(json(part)); fields["sequence"] = .integer(lastSequence)
        operations.append(try decodeOperation(.object(fields)))
      }
    }
    let references = commits.map { ReadStateReference(uri: $0.uri, cid: $0.cid) }.sorted { $0.uri < $1.uri }
    return try .init(baseline: baseline, actions: actions, projection: ReadStateProjection(operations: operations, lastSequence: lastSequence, protocolVersion: 2),
      maxLamport: maxLamport, digest: cid(json(references)), recordCount: recordCount, recordBytes: recordBytes)
  }
}
