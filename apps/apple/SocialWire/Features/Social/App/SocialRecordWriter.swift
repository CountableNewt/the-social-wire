import Feeds
import Foundation

/// Create/delete toggles for the viewer's own repo records used by Social actions.
struct SocialRecordWriter: Sendable {
    let did: String
    let procedure: @Sendable (String, Data) async throws -> Data

    /// Deletes `existingRecordURI` when present; otherwise creates a record and returns its URI.
    func toggle(collection: String, existingRecordURI: String?, record fields: [String: Any]) async throws -> String? {
        if let existingRecordURI, let rkey = existingRecordURI.split(separator: "/").last.map(String.init) {
            try await delete(collection: collection, rkey: rkey)
            return nil
        }
        var record = fields
        record["$type"] = collection
        record["createdAt"] = ISO8601DateFormatter().string(from: Date())
        let body = try JSONSerialization.data(withJSONObject: ["repo": did, "collection": collection, "record": record])
        let response = try await procedure("com.atproto.repo.createRecord", body)
        let object = try JSONSerialization.jsonObject(with: response) as? [String: Any]
        return object?["uri"] as? String
    }

    /// Writes or clears an Atmo RSVP and returns the record key now holding the RSVP, if any.
    func rsvp(eventURI: String, eventCID: String, status: AtmoRsvpStatus?, existingRkey: String?) async throws -> String? {
        let collection = "community.lexicon.calendar.rsvp"
        guard let status else {
            if let existingRkey { try await delete(collection: collection, rkey: existingRkey) }
            return nil
        }
        let record: [String: Any] = [
            "$type": collection,
            "status": "\(collection)#\(status.rawValue)",
            "subject": ["uri": eventURI, "cid": eventCID],
            "createdAt": ISO8601DateFormatter().string(from: Date()),
        ]
        var payload: [String: Any] = ["repo": did, "collection": collection, "record": record]
        if let existingRkey { payload["rkey"] = existingRkey }
        let method = existingRkey == nil ? "com.atproto.repo.createRecord" : "com.atproto.repo.putRecord"
        let response = try await procedure(method, try JSONSerialization.data(withJSONObject: payload))
        if let existingRkey { return existingRkey }
        let object = try JSONSerialization.jsonObject(with: response) as? [String: Any]
        return (object?["uri"] as? String)?.split(separator: "/").last.map(String.init)
    }

    private func delete(collection: String, rkey: String) async throws {
        let body = try JSONSerialization.data(withJSONObject: ["repo": did, "collection": collection, "rkey": rkey])
        _ = try await procedure("com.atproto.repo.deleteRecord", body)
    }
}
