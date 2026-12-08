import Foundation
import Observation
import ReadStateCore

@MainActor @Observable
final class PersonalSpaceLoginMigration {
    enum Status: Equatable {
        case checking, unavailable(String), migration(Migration), ready
    }
    enum Migration: Equatable {
        case moving(String), failed(String), reconnectScheduling
    }
    private(set) var status: Status = .checking
    private var runID = UUID()

    func fail(_ error: Error) {
        if case .migration = status {
            status = .migration(.failed(error.localizedDescription))
        } else {
            status = .unavailable((error as? PersonalSpaceRequestError)?.accountCheckDescription ?? error.localizedDescription)
        }
    }

    func reset() {
        runID = UUID()
        status = .checking
    }

    func run(client: PersonalSpaceClient, prepareDrafts: () async throws -> Bool, importDrafts: () async throws -> Void,
             historyIsPrivate: () async throws -> Bool, recoverHistory: () async throws -> Void, migrateSchedules: () async throws -> ScheduledContentPrivacy.Result) async -> Bool {
        reset()
        let attempt = runID
        func check() throws {
            try Task.checkCancellation()
            if attempt != runID { throw CancellationError() }
        }
        do {
            let actor = try await client.actorRecord()
            try check()
            if try await client.setActorCompletion(false, previous: actor) {
                client.acceptLoginMigration()
            } else {
                guard try await client.ensure() != nil else { try check(); status = .ready; return true }
                var commit = try await client.publicHead()
                let hasPublic = try await client.containsScopedRecords(inSpace: false)
                let hasPrivate = hasPublic ? false : try await client.containsScopedRecords(inSpace: true)
                let hasDrafts = try await prepareDrafts()
                let historyVerified = !hasPublic && hasPrivate && !hasDrafts ? try await historyIsPrivate() : false
                try check()
                if !historyVerified {
                    status = .migration(.moving("Moving Article Drafts"))
                    // Copy dependency records before their heads or revisions.
                    for name in PersonalSpaceClient.draftCollections {
                        try check()
                        client.retryPublicCleanup(collection: name)
                        _ = try await client.migrateCollection(collection: name)
                    }
                    if hasDrafts { try await importDrafts() }
                    try check()
                    status = .migration(.moving("Moving Read State and Preferences"))
                    let collections = PersonalSpaceClient.journalCollections + PersonalSpaceClient.historicalMarks
                        + [PDSRecordService.preferences, PDSRecordService.legacyPreferences, "app.thesocialwire.scheduleRevision"]
                    for name in collections {
                        try check()
                        client.retryPublicCleanup(collection: name)
                        _ = try await client.migrateCollection(collection: name)
                    }
                    try await recoverHistory()
                    try check()
                    status = .migration(.moving("Moving Scheduled Posts and Articles"))
                    switch try await migrateSchedules() {
                    case .verified: break
                    case .reconnect: try check(); status = .migration(.reconnectScheduling); return false
                    case .signIn: throw PersonalSpaceRequestError(status: 403, code: "InsufficientScope")
                    default: throw SocialWireError.badResponse("Could Not Verify Scheduled Posts and Articles. Retry Migration.")
                    }
                    try check()
                    guard client.pendingCleanupCollections.isEmpty else { throw PersonalSpaceRequestError(status: 403, code: "CleanupPermissionRequired") }
                    commit = try await client.publicHead()
                    guard try await !client.containsScopedRecords(inSpace: false) else {
                        throw SocialWireError.badResponse("Public Records Remain. Retry To Finish Moving Them.")
                    }
                }
                try check()
                try await client.setActorCompletion(true, previous: try await client.actorRecord(), commit: commit)
                client.acceptLoginMigration()
            }
            try check()
            status = .ready
            return true
        } catch {
            if attempt == runID { fail(error) }
            return false
        }
    }
}
