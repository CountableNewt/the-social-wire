import Crypto
import Foundation

/// Append-only Space history. Commit records expose only complete CID-verified shards;
/// independent device actions never compete for a mutable manifest.
public enum ReadStateSpaceJournal {
  public static let collection = "app.thesocialwire.readStateJournal"
  public static let shardCollection = "app.thesocialwire.readStateJournalShard"
  static let maxBytes = 16 * 1024 * 1024
  static let maxRecords = 4096

  static func encoded(_ value: ReadStateJSONValue) throws -> Data {
    let encoder = JSONEncoder(); encoder.outputFormatting = [.withoutEscapingSlashes]
    return try encoder.encode(value)
  }
  static func json<T: Encodable>(_ value: T) throws -> ReadStateJSONValue { try ReadStateV2CanonicalHash.value(value) }
  static func object(_ value: ReadStateJSONValue) throws -> [String: ReadStateJSONValue] {
    guard case .object(let fields) = value else { throw ReadStateError.invalidRecord }; return fields
  }
  static func string(_ value: ReadStateJSONValue?) throws -> String {
    guard case .string(let string) = value else { throw ReadStateError.invalidRecord }; return string
  }
  static func integer(_ value: ReadStateJSONValue?) throws -> Int64 {
    guard case .integer(let value) = value, (0...ReadStateValidation.maximumSequence).contains(value) else { throw ReadStateError.invalidRecord }; return value
  }
  static func array(_ value: ReadStateJSONValue?) throws -> [ReadStateJSONValue] {
    guard case .array(let values) = value else { throw ReadStateError.invalidRecord }; return values
  }
  static func known(_ fields: [String: ReadStateJSONValue], _ keys: [String]) throws {
    guard fields.keys.allSatisfy(keys.contains) else { throw ReadStateError.invalidRecord }
  }
  public static func cid(_ value: ReadStateJSONValue) throws -> String {
    let bytes = try ReadStateV2CanonicalHash.bytes(value)
    let binary = Data([1, 0x71, 0x12, 0x20]) + Data(SHA256.hash(data: bytes))
    let alphabet = Array("abcdefghijklmnopqrstuvwxyz234567"); var result = "b", buffer: UInt32 = 0, bits = 0
    for byte in binary {
      buffer = (buffer << 8) | UInt32(byte); bits += 8
      while bits >= 5 { bits -= 5; result.append(alphabet[Int((buffer >> UInt32(bits)) & 31)]) }
      buffer &= (1 << UInt32(bits)) - 1
    }
    if bits > 0 { result.append(alphabet[Int((buffer << UInt32(5 - bits)) & 31)]) }; return result
  }
  static func validate(_ scope: ReadStateSpaceJournalScope) throws {
    guard scope.viewerDid.utf8.count <= 2048, scope.spaceUri.utf8.count <= 4096,
      scope.viewerDid.range(of: #"^did:[a-z]+:[^\s/?#]+$"#, options: .regularExpression) != nil,
      scope.spaceUri.range(of: #"^at:space/did:[a-z]+:[^\s/?#]+/[a-zA-Z][a-zA-Z0-9.-]+/[a-zA-Z0-9._~:-]+$"#, options: .regularExpression) != nil else { throw ReadStateError.invalidRecord }
  }
  static func validate(_ order: ReadStateSpaceJournalOrder) throws {
    guard (1...ReadStateValidation.maximumSequence).contains(order.counter), (1...ReadStateValidation.maximumSequence).contains(order.lamport),
      order.deviceId.range(of: #"^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$"#, options: .regularExpression) != nil else { throw ReadStateError.invalidRecord }
  }
  static func uri(_ scope: ReadStateSpaceJournalScope, _ collection: String, _ key: String) throws -> String {
    try validate(scope)
    guard key != ".", key != "..", key.range(of: #"^[a-zA-Z0-9._~:-]{1,512}$"#, options: .regularExpression) != nil else { throw ReadStateError.invalidReference }
    return "\(scope.spaceUri)/\(scope.viewerDid)/\(collection)/\(key)"
  }
  public static func actionKey(scope: ReadStateSpaceJournalScope, actionId: String) throws -> String {
    try validate(scope)
    return try cid(.array([.string("app.thesocialwire.space-read-state/action/v1"), json(scope), .string(actionId)]))
  }
  static func verify(_ record: ReadStateSpaceJournalRecord, scope: ReadStateSpaceJournalScope, collection: String, key: String, expected: String? = nil) throws {
    guard record.uri == (try uri(scope, collection, key)), expected == nil || record.cid == expected else { throw ReadStateError.invalidReference }
    guard try encoded(record.value).count <= ReadStateValidation.maximumRecordBytes else { throw ReadStateError.sizeLimit }
    guard try cid(record.value) == record.cid else { throw ReadStateError.invalidReference }
  }
  static func intent(_ operation: ReadStateOperation) throws -> ReadStateJSONValue {
    var fields = try object(json(operation)); fields.removeValue(forKey: "sequence"); return .object(fields)
  }
  static func decodeOperation(_ value: ReadStateJSONValue, sequence: Int64? = nil) throws -> ReadStateOperation {
    var fields = try object(value)
    try known(fields, ["actionId", "sequence", "state", "actedAt", "selection", "boundaries", "subjectUris", "calendar"])
    if let sequence { guard fields["sequence"] == nil else { throw ReadStateError.invalidRecord }; fields["sequence"] = .integer(sequence) }
    if let calendar = fields["calendar"] { try known(object(calendar), ["cutoff", "timeZone", "referenceDate"]) }
    if let boundaries = fields["boundaries"] {
      for boundary in try array(boundaries) {
        let b = try object(boundary); try known(b, ["scope", "createdAt", "entryId"])
        guard let scope = b["scope"] else { throw ReadStateError.invalidRecord }
        try known(object(scope), ["publicationId", "authorDid", "publicationSiteKeys"])
      }
    }
    let operation = try JSONDecoder().decode(ReadStateOperation.self, from: encoded(.object(fields)))
    try ReadStateValidation.validate(operation); return operation
  }
  static func references(_ value: ReadStateJSONValue?) throws -> [ReadStateReference] {
    let values = try array(value); guard values.count <= maxRecords else { throw ReadStateError.sizeLimit }
    return try values.map { entry in
      let fields = try object(entry); try known(fields, ["uri", "cid"])
      let uri = try string(fields["uri"]), cid = try string(fields["cid"])
      guard !cid.isEmpty, cid.utf8.count <= 256 else { throw ReadStateError.invalidReference }
      return .init(uri: uri, cid: cid)
    }
  }
  static func sameScope(_ fields: [String: ReadStateJSONValue], _ scope: ReadStateSpaceJournalScope) throws {
    guard try integer(fields["version"]) == 1, let raw = fields["scope"], try raw == json(scope) else { throw ReadStateError.invalidRecord }
  }
  static func compare(_ a: ReadStateSpaceJournalOrder, _ b: ReadStateSpaceJournalOrder) -> Bool {
    if a.lamport != b.lamport { return a.lamport < b.lamport }
    if a.deviceId != b.deviceId { return a.deviceId < b.deviceId }; return a.counter < b.counter
  }
  static func fragments(_ operations: [ReadStateOperation]) throws -> [ReadStateOperation] {
    var result: [ReadStateOperation] = []
    for operation in operations {
      try ReadStateValidation.validate(operation)
      let values = try object(json(operation)); let key = operation.selection == .exact ? "subjectUris" : "boundaries"
      let entries = try array(values[key]); var index = 0
      while index < entries.count {
        var count = min(operation.selection == .exact ? 256 : 128, entries.count - index)
        var candidate = values
        while true {
          candidate[key] = .array(Array(entries[index..<(index + count)]))
          let wrapper: ReadStateJSONValue = .object(["$type": .string(ReadStateChunk.collection), "version": .integer(1),
            "previous": .object(["uri": .string(String(repeating: "a", count: 2800)), "cid": .string(String(repeating: "c", count: 256))]), "operations": .array([.object(candidate)])])
          if try encoded(wrapper).count <= ReadStateValidation.maximumRecordBytes { break }
          guard count > 1 else { throw ReadStateError.sizeLimit }; count = max(1, count / 2)
        }
        result.append(try decodeOperation(.object(candidate))); index += count
      }
    }; return result
  }
  public static func canonicalBaseline(_ baseline: ReadStateSpaceJournalBaseline) throws -> ReadStateSpaceJournalBaseline {
    guard baseline.operations.count <= 1_000_000, baseline.sources.count <= maxRecords else { throw ReadStateError.sizeLimit }
    let values = try fragments(baseline.operations).map { ($0, try cid(json($0))) }.sorted { $0.0.sequence != $1.0.sequence ? $0.0.sequence < $1.0.sequence : $0.1 < $1.1 }
    let sources = baseline.sources.sorted { $0.uri != $1.uri ? $0.uri < $1.uri : $0.cid < $1.cid }
    let result = ReadStateSpaceJournalBaseline(operations: values.map(\.0), lastSequence: baseline.lastSequence, sources: sources)
    _ = try ReadStateProjection(operations: result.operations, lastSequence: result.lastSequence, protocolVersion: 2)
    guard try encoded(json(result)).count <= maxBytes else { throw ReadStateError.sizeLimit }; return result
  }

  public struct Plan: Sendable { public let shards: [ReadStateSpaceJournalRecord]; public let commit: ReadStateSpaceJournalRecord }
  static func plan(scope: ReadStateSpaceJournalScope, owner: String, base: [String: ReadStateJSONValue], values: [ReadStateJSONValue]) throws -> Plan {
    var shards: [ReadStateSpaceJournalRecord] = [], items: [ReadStateJSONValue] = []
    let kind = try string(base["kind"])
    func shard(_ values: [ReadStateJSONValue]) throws -> ReadStateJSONValue {
      .object(["$type": .string(shardCollection), "version": .integer(1), "scope": try json(scope), "ownerKey": .string(owner),
        "index": .integer(Int64(shards.count)), "kind": .string(kind), kind == "action" ? "parts" : "operations": .array(values)])
    }
    func flush() throws {
      guard !items.isEmpty else { return }; let value = try shard(items), key = "\(owner)-\(shards.count)"
      shards.append(.init(uri: try uri(scope, shardCollection, key), cid: try cid(value), value: value)); items = []
    }
    for value in values {
      if try !items.isEmpty && (items.count >= 128 || encoded(shard(items + [value])).count > ReadStateValidation.maximumRecordBytes) { try flush() }
      items.append(value); guard try encoded(shard(items)).count <= ReadStateValidation.maximumRecordBytes else { throw ReadStateError.sizeLimit }
    }; try flush()
    var fields = base; fields["$type"] = .string(collection); fields["version"] = .integer(1); fields["scope"] = try json(scope)
    fields["shards"] = try json(shards.map { ReadStateReference(uri: $0.uri, cid: $0.cid) })
    let value = ReadStateJSONValue.object(fields), commit = ReadStateSpaceJournalRecord(uri: try uri(scope, collection, owner), cid: try cid(value), value: value)
    let all = shards + [commit]
    guard all.count <= maxRecords, try all.reduce(0, { try $0 + encoded($1.value).count }) <= maxBytes,
      try encoded(value).count <= ReadStateValidation.maximumRecordBytes else { throw ReadStateError.sizeLimit }
    return .init(shards: shards, commit: commit)
  }
  public static func planBaseline(scope: ReadStateSpaceJournalScope, baseline: ReadStateSpaceJournalBaseline) throws -> Plan {
    let canonical = try canonicalBaseline(baseline)
    guard canonical.sources.allSatisfy({ $0.uri.hasPrefix("at://\(scope.viewerDid)/") && !$0.cid.isEmpty && $0.cid.utf8.count <= 256 }) else { throw ReadStateError.invalidReference }
    return try plan(scope: scope, owner: "baseline", base: ["kind": .string("baseline"), "lastSequence": .integer(canonical.lastSequence),
      "sources": json(canonical.sources), "payloadHash": .string(cid(json(canonical))), "itemCount": .integer(Int64(canonical.operations.count))], values: canonical.operations.map(json))
  }
  static func canonicalActionParts(_ operations: [ReadStateOperation]) throws -> [ReadStateOperation] {
    guard let first = operations.first else { throw ReadStateError.invalidRecord }
    _ = try ReadStateSemanticCompactor.originalIntentHash(partsJSON: JSONEncoder().encode(operations))
    let key = first.selection == .exact ? "subjectUris" : "boundaries"
    let values = try operations.flatMap { try array(object(json($0))[key]) }
    if first.selection == .exact {
      let subjects = try values.map { try string($0) }
      guard Set(subjects).count == subjects.count else { throw ReadStateError.invalidRecord }
    }
    var base = try object(json(first)), result: [ReadStateOperation] = [], index = 0
    while index < values.count {
      var count = min(first.selection == .exact ? 256 : 128, values.count - index)
      while true {
        base[key] = .array(Array(values[index..<(index + count)]))
        let wrapper: ReadStateJSONValue = .object(["$type": .string(ReadStateChunk.collection), "version": .integer(1),
          "previous": .object(["uri": .string(String(repeating: "a", count: 2800)), "cid": .string(String(repeating: "c", count: 256))]), "operations": .array([.object(base)])])
        if try encoded(wrapper).count <= ReadStateValidation.maximumRecordBytes { break }
        guard count > 1 else { throw ReadStateError.sizeLimit }; count = max(1, count / 2)
      }
      result.append(try decodeOperation(.object(base))); index += count
    }
    return result
  }
  public static func planAction(scope: ReadStateSpaceJournalScope, operations: [ReadStateOperation], order: ReadStateSpaceJournalOrder) throws -> Plan {
    try validate(order); guard let first = operations.first else { throw ReadStateError.invalidRecord }
    let parts = try canonicalActionParts(operations)
    let hash = try ReadStateSemanticCompactor.originalIntentHash(partsJSON: JSONEncoder().encode(parts))
    return try plan(scope: scope, owner: actionKey(scope: scope, actionId: first.actionId), base: ["kind": .string("action"),
      "actionId": .string(first.actionId), "order": json(order), "payloadHash": .string(hash),
      "itemCount": .integer(Int64(parts.reduce(0) { $0 + ($1.subjectUris?.count ?? $1.boundaries?.count ?? 0) }))], values: parts.map(intent))
  }
}
