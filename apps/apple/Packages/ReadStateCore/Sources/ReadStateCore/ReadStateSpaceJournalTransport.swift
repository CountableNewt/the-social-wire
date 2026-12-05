import Foundation

/// Implementations authenticate to the viewer's PDS. createRecord must never overwrite.
public struct ReadStateSpaceJournalTransport: Sendable {
  public let scope: ReadStateSpaceJournalScope
  public let listRecords: @Sendable (String, String?) async throws -> (records: [ReadStateSpaceJournalRecord], cursor: String?)
  public let getRecord: @Sendable (String, String) async throws -> ReadStateSpaceJournalRecord?
  public let createRecord: @Sendable (String, String, ReadStateJSONValue) async throws -> ReadStateReference
  public init(scope: ReadStateSpaceJournalScope,
    listRecords: @escaping @Sendable (String, String?) async throws -> (records: [ReadStateSpaceJournalRecord], cursor: String?),
    getRecord: @escaping @Sendable (String, String) async throws -> ReadStateSpaceJournalRecord?,
    createRecord: @escaping @Sendable (String, String, ReadStateJSONValue) async throws -> ReadStateReference) {
    self.scope = scope; self.listRecords = listRecords; self.getRecord = getRecord; self.createRecord = createRecord
  }
}
