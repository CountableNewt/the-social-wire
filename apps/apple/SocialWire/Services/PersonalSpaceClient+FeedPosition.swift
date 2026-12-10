import Foundation
import ReadStateCore

extension PersonalSpaceClient {
    func feedPosition(for scope: FeedPositionScope) async throws -> FeedPosition? {
        guard did == scope.viewer else { throw ReadStateSyncFailure.accountChanged }
        let record = try await getMigratedRecord(collection: PDSRecordService.preferences, rkey: "self").record
        return FeedPosition(value: record?.value.object?["feedPositions"]?.object?[scope.key])
    }

    func saveFeedPosition(_ anchor: FeedPosition, for scope: FeedPositionScope) async throws {
        guard did == scope.viewer else { throw ReadStateSyncFailure.accountChanged }
        _ = try await updatePrivatePreferences { current in
            var positions = current?["feedPositions"]?.object ?? [:]
            guard anchor.isNewer(than: FeedPosition(value: positions[scope.key])) else { return nil }
            positions[scope.key] = anchor.value
            var record = current ?? ["$type": .string(PDSRecordService.preferences), "createdAt": .string(anchor.updatedAt)]
            record["feedPositions"] = .object(positions)
            record["updatedAt"] = .string(DateFormatters.string())
            return record
        }
    }

    /// Serialize local singleton mutations. Always read the private record immediately before changing it.
    func updatePrivatePreferences(
        _ transform: @escaping @MainActor ([String: JSONValue]?) -> [String: JSONValue]?
    ) async throws -> Bool {
        let previous = preferencesMutation
        let task = Task {
            _ = await previous?.result
            let collection = PDSRecordService.preferences
            let snapshot = try await getMigratedRecord(collection: collection, rkey: "self")
            guard snapshot.supported else { return false }
            guard let record = transform(snapshot.record?.value.object) else { return true }
            if snapshot.record == nil {
                do {
                    _ = try await createRecord(collection: collection, rkey: "self", record: .object(record))
                    return true
                } catch let error as PersonalSpaceRequestError where error.code == "RecordAlreadyExists" {
                    let existing = try await getRecord(collection: collection, rkey: "self")
                    guard let merged = transform(existing?.value.object) else { return true }
                    return try await putRecord(collection: collection, rkey: "self", record: .object(merged))
                }
            }
            return try await putRecord(collection: collection, rkey: "self", record: .object(record))
        }
        preferencesMutation = task
        return try await task.value
    }
}
