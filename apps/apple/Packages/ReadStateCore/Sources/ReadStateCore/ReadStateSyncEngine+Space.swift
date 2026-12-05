import Foundation

extension ReadStateSyncEngine {
  /// Durable before the public CAS fence; every subsequent public writer rejects it.
  public func beginSpaceMigration(spaceUri: String) throws {
    guard !flushing, outbox.spaceMigration == nil || outbox.spaceMigration == spaceUri else { throw ReadStateSyncFailure.conflict }
    let previous = outbox; outbox.spaceMigration = spaceUri
    do { try persist() } catch { outbox = previous; throw error }
  }
  public func pendingSpaceTransfer(projection: ReadStateProjection?) throws -> [ReadStateSpaceTransferJob] {
    guard !flushing, outbox.spaceMigration != nil else { throw ReadStateSyncFailure.conflict }
    let previous = outbox
    var committed = Set<String>()
    var acknowledged: ReadStateDeviceReceipt?
    if let projection {
      if projection.protocolVersion == 2, let local = outbox.v2?.acknowledged {
        let remote = try projection.deviceReceipts.first { $0.deviceId == local.deviceId }
          ?? ReadStateDeviceReceipt(viewerDid: viewerDid, deviceId: local.deviceId)
        let pending = outbox.jobs.flatMap { $0.v2Actions ?? [] }
        guard pending.enumerated().allSatisfy({ $0.element.counter == local.committedCounter + 1 + Int64($0.offset) }) else { throw ReadStateSyncFailure.corruptOutbox }
        let count = try local.verifiedAcknowledgement(remote, pendingIntentHashes: pending.map(\.intentHash))
        committed.formUnion(pending.prefix(count).map(\.actionId)); acknowledged = remote
      }
      let receipts = Dictionary(uniqueKeysWithValues: projection.legacyReceipts.map { ($0.actionId, $0) })
      let existing = Dictionary(grouping: projection.operations, by: \.actionId)
      for job in outbox.jobs where job.expectedLegacyRevision == nil {
        for parts in ReadStateV2PublicationBuilder.actionGroups(job.operations) {
          let id = parts[0].actionId, hash = try ReadStateV2PublicationBuilder.hash(parts)
          if let receipt = receipts[id] {
            guard receipt.originalIntentHash == hash else { throw ReadStateError.conflictingSequence }; committed.insert(id)
          } else if projection.protocolVersion == 1, let old = existing[id] {
            guard try ReadStateV2PublicationBuilder.hash(old) == hash else { throw ReadStateError.conflictingSequence }; committed.insert(id)
          }
        }
      }
    }
    if let acknowledged { outbox.v2?.acknowledged = acknowledged }
    for index in outbox.jobs.indices {
      outbox.jobs[index].operations.removeAll { committed.contains($0.actionId) }
      outbox.jobs[index].localOverlay?.removeAll { committed.contains($0.actionId) }
      outbox.jobs[index].v2Actions?.removeAll { committed.contains($0.actionId) }
    }
    // Caller invokes only after the private baseline is server-confirmed.
    outbox.jobs.removeAll { $0.expectedLegacyRevision != nil || $0.operations.isEmpty }
    do { try persist() } catch { outbox = previous; throw error }
    return outbox.jobs.map { .init(operations: $0.operations, localOverlay: $0.localOverlay) }
  }
  /// A private outbox's durable enqueue has taken ownership of these identities.
  public func acknowledgeSpaceTransfer(actionIds: Set<String>) throws {
    guard !flushing, outbox.spaceMigration != nil else { throw ReadStateSyncFailure.conflict }
    let previous = outbox
    for index in outbox.jobs.indices {
      outbox.jobs[index].operations.removeAll { actionIds.contains($0.actionId) }
      outbox.jobs[index].localOverlay?.removeAll { actionIds.contains($0.actionId) }
      outbox.jobs[index].v2Actions?.removeAll { actionIds.contains($0.actionId) }
    }
    outbox.jobs.removeAll { $0.operations.isEmpty }
    do { try persist() } catch { outbox = previous; throw error }
  }
}
