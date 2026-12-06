import Foundation

public struct ReadStateSpaceJournalBaseline: Codable, Sendable {
  public let operations: [ReadStateOperation]
  public let lastSequence: Int64
  public let sources: [ReadStateReference]
  public init(operations: [ReadStateOperation], lastSequence: Int64, sources: [ReadStateReference]) {
    self.operations = operations; self.lastSequence = lastSequence; self.sources = sources
  }
}
