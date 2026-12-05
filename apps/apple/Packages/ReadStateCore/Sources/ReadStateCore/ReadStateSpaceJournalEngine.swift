import Foundation

/// Owns durable device/Lamport allocations. An unknown-success retry always uses
/// the same action key and order; acknowledgment follows server projection verification.
public actor ReadStateSpaceJournalEngine {
  struct Job: Codable, Sendable {
    let operations: [ReadStateOperation]
    let localOverlay: [ReadStateOperation]?
    let order: ReadStateSpaceJournalOrder
  }
  struct Outbox: Codable, Sendable {
    let scope: ReadStateSpaceJournalScope
    let deviceId: String
    var counter: Int64 = 0
    var lamport: Int64 = 0
    var jobs: [Job] = []
    var failures = 0
    var retryAfter: Date?
  }
  private let storage: ReadStateOwnedFileStorage<Outbox>
  private let transport: ReadStateSpaceJournalTransport
  private let confirm: @Sendable () async throws -> Void
  private var outbox: Outbox
  private var flushing = false
  public init(file: URL, transport: ReadStateSpaceJournalTransport, confirm: @escaping @Sendable () async throws -> Void) throws {
    storage = .init(file: file); self.transport = transport; self.confirm = confirm
    outbox = try storage.claim(initial: .init(scope: transport.scope, deviceId: UUID().uuidString.lowercased()), belongsToViewer: { $0.scope == transport.scope })
  }
  public var pendingCount: Int { outbox.jobs.count }
  public var retryAfter: Date? { outbox.retryAfter }
  public var pendingLocalOperations: [ReadStateOperation] { outbox.jobs.flatMap { $0.localOverlay ?? $0.operations } }
  public func observe(maxLamport: Int64) throws {
    let previous = outbox; outbox.lamport = max(outbox.lamport, maxLamport)
    do { try storage.write(outbox) } catch { outbox = previous; throw error }
  }
  public func enqueue(_ operations: [ReadStateOperation], localOverlay: [ReadStateOperation]? = nil) throws {
    guard !operations.isEmpty else { return }
    for operation in operations + (localOverlay ?? []) { try ReadStateValidation.validate(operation) }
    let previous = outbox
    var order: [String] = [], groups: [String: [ReadStateOperation]] = [:]
    for operation in operations { if groups[operation.actionId] == nil { order.append(operation.actionId) }; groups[operation.actionId, default: []].append(operation) }
    do {
      for actionId in order {
      if let existing = outbox.jobs.first(where: { $0.operations.first?.actionId == actionId }) {
        guard try ReadStateV2PublicationBuilder.hash(existing.operations) == ReadStateV2PublicationBuilder.hash(groups[actionId]!) else { throw ReadStateSyncFailure.conflict }
        continue
      }
      guard outbox.counter < ReadStateValidation.maximumSequence, outbox.lamport < ReadStateValidation.maximumSequence else { throw ReadStateError.sizeLimit }
      outbox.counter += 1; outbox.lamport += 1
      let allocated = ReadStateSpaceJournalOrder(lamport: outbox.lamport, deviceId: outbox.deviceId, counter: outbox.counter)
      let parts = groups[actionId]!
      _ = try ReadStateSpaceJournal.planAction(scope: transport.scope, operations: parts, order: allocated)
        outbox.jobs.append(.init(operations: parts, localOverlay: localOverlay, order: allocated))
      }
      try storage.write(outbox)
    } catch { outbox = previous; throw error }
  }
  public func flush(now: Date = Date()) async throws {
    guard !flushing, outbox.retryAfter.map({ $0 <= now }) ?? true else { return }
    flushing = true; defer { flushing = false }
    do {
      while let job = outbox.jobs.first {
        try Task.checkCancellation()
        _ = try await ReadStateSpaceJournal.append(transport, operations: job.operations, order: job.order)
        try await confirm()
        let loaded = try await ReadStateSpaceJournal.load(transport)
        let previous = outbox
        outbox.jobs.removeFirst(); outbox.failures = 0; outbox.retryAfter = nil
        outbox.lamport = max(outbox.lamport, loaded.maxLamport)
        do { try storage.write(outbox) } catch { outbox = previous; throw error }
      }
    } catch {
      outbox.failures += 1
      outbox.retryAfter = now.addingTimeInterval(min(300, pow(2, Double(min(outbox.failures, 8)))))
      try? storage.write(outbox)
      throw error
    }
  }
}
