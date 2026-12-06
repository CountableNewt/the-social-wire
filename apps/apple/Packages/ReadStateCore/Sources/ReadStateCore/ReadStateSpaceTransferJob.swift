public struct ReadStateSpaceTransferJob: Sendable {
  public let operations: [ReadStateOperation]
  public let localOverlay: [ReadStateOperation]?
}
