import Foundation

public struct ReadStateSpaceJournalSnapshot: Sendable {
  public let baseline: ReadStateSpaceJournalBaseline?
  public let actions: [Action]
  public let projection: ReadStateProjection
  public let maxLamport: Int64
  public let digest: String
  public let recordCount: Int
  public let recordBytes: Int

  public struct Action: Sendable {
    public let operations: [ReadStateOperation]
    public let order: ReadStateSpaceJournalOrder
  }
}
