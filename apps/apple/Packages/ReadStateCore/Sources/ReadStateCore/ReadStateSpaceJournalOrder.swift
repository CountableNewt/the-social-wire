import Foundation

/// Allocate and persist before the first create; retries reuse this exact identity.
public struct ReadStateSpaceJournalOrder: Codable, Sendable, Equatable {
  public let lamport: Int64
  public let deviceId: String
  public let counter: Int64
  public init(lamport: Int64, deviceId: String, counter: Int64) { self.lamport = lamport; self.deviceId = deviceId; self.counter = counter }
}
