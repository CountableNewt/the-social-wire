import Foundation
import Observation

/// Viewer-scoped mutes and blocks, read from AppView responses as they arrive.
///
/// The AppView indexes a new choice after the write succeeds, so each confirmed choice wins
/// over responses that still show the old state, until a response agrees with it.
@MainActor
@Observable
final class SocialRelationshipStore {
    private var accounts: [String: SocialRelationship] = [:]
    private var mutedThreads = Set<String>()
    /// Changes once per confirmed action. Views that caused it may already be gone.
    private(set) var confirmedActions = 0
    @ObservationIgnored private var pendingMutes: [String: Bool] = [:]
    /// The outer optional is "no pending choice"; the inner one is an unblock.
    @ObservationIgnored private var pendingBlocks: [String: String?] = [:]
    @ObservationIgnored private var pendingThreads: [String: Bool] = [:]

    func relationship(with did: String) -> SocialRelationship {
        accounts[did] ?? SocialRelationship()
    }

    func isThreadMuted(rootURI: String) -> Bool {
        mutedThreads.contains(rootURI)
    }

    func confirm(_ action: SocialModerationAction, blockingURI: String? = nil) {
        switch action {
        case let .muteAccount(did): setMuted(true, did: did)
        case let .unmuteAccount(did): setMuted(false, did: did)
        case let .blockAccount(did): setBlocking(blockingURI, did: did)
        case let .unblockAccount(did, _): setBlocking(nil, did: did)
        case let .muteThread(rootURI): setThreadMuted(true, rootURI: rootURI)
        case let .unmuteThread(rootURI): setThreadMuted(false, rootURI: rootURI)
        case .report: break
        }
        confirmedActions += 1
    }

    /// Reads one object of an AppView response; the caller walks nested objects.
    func ingest(_ object: [String: JSONValue]) {
        guard let viewer = object["viewer"]?.object else { return }
        if let did = object["did"]?.string, object["handle"]?.string != nil,
           let relationship = SocialRelationship(viewer: viewer) {
            store(reconciled(relationship, did: did), did: did)
        } else if let uri = object["uri"]?.string, object["author"]?.object != nil,
                  let record = object["record"]?.object {
            let rootURI = record["reply"]?.object?["root"]?.object?["uri"]?.string ?? uri
            ingestThread(isMuted: viewer["threadMuted"] == .bool(true), rootURI: rootURI)
        }
    }

    private func reconciled(_ relationship: SocialRelationship, did: String) -> SocialRelationship {
        var result = relationship
        if let muted = pendingMutes[did] {
            if relationship.isMuted == muted { pendingMutes[did] = nil } else { result.isMuted = muted }
        }
        if let blocking = pendingBlocks[did] {
            if (relationship.blockingURI == nil) == (blocking == nil) {
                pendingBlocks.removeValue(forKey: did)
            } else {
                result.blockingURI = blocking
            }
        }
        return result
    }

    private func ingestThread(isMuted: Bool, rootURI: String) {
        if let pending = pendingThreads[rootURI] {
            guard pending == isMuted else { return }
            pendingThreads[rootURI] = nil
        }
        storeThread(isMuted: isMuted, rootURI: rootURI)
    }

    private func setMuted(_ isMuted: Bool, did: String) {
        pendingMutes[did] = isMuted
        var value = relationship(with: did)
        value.isMuted = isMuted
        store(value, did: did)
    }

    private func setBlocking(_ uri: String?, did: String) {
        pendingBlocks.updateValue(uri, forKey: did)
        var value = relationship(with: did)
        value.blockingURI = uri
        store(value, did: did)
    }

    private func setThreadMuted(_ isMuted: Bool, rootURI: String) {
        pendingThreads[rootURI] = isMuted
        storeThread(isMuted: isMuted, rootURI: rootURI)
    }

    /// Every visible post observes this store, so unchanged values must not publish.
    private func store(_ value: SocialRelationship, did: String) {
        let next = value == SocialRelationship() ? nil : value
        if accounts[did] != next { accounts[did] = next }
    }

    private func storeThread(isMuted: Bool, rootURI: String) {
        guard mutedThreads.contains(rootURI) != isMuted else { return }
        if isMuted { mutedThreads.insert(rootURI) } else { mutedThreads.remove(rootURI) }
    }
}
