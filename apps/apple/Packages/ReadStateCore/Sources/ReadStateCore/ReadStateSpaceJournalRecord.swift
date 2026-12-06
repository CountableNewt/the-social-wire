import Foundation

public struct ReadStateSpaceJournalRecord: Codable, Sendable, Equatable {
  public let uri: String
  public let cid: String
  public let value: ReadStateJSONValue
  public init(uri: String, cid: String, value: ReadStateJSONValue) { self.uri = uri; self.cid = cid; self.value = value }
}
