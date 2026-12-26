import Foundation

enum TealListeningStatusLoader {
    /// Reads public status records without attaching the viewer's OAuth credentials.
    static func load(did: String, now: Date = .now) async -> TealListeningStatus? {
        guard let pds = try? await ATProtoPublicRepository.resolvePDS(for: did), !Task.isCancelled else { return nil }
        var latest: TealListeningStatus?
        for collection in TealListeningStatus.collections {
            let uri = "at://\(did)/\(collection)/self"
            guard let data = try? await ATProtoPublicRepository.record(uri: uri, pds: pds),
                  !Task.isCancelled,
                  let reply = try? JSONDecoder().decode(JSONValue.self, from: data).object,
                  reply["uri"]?.string == uri, let value = reply["value"],
                  let status = TealListeningStatus.parse(value, collection: collection, now: now) else { continue }
            if latest.map({ status.startedAt > $0.startedAt }) ?? true { latest = status }
        }
        return latest
    }
}
