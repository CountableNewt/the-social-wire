import Foundation

public struct ReadStateSpaceJournalScope: Codable, Sendable, Equatable {
  public let viewerDid: String
  public let spaceUri: String
  public init(viewerDid: String, spaceUri: String) { self.viewerDid = viewerDid; self.spaceUri = spaceUri }
}
