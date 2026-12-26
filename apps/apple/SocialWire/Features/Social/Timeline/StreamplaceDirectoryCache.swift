import Foundation

actor StreamplaceDirectoryCache {
    struct Stream: Sendable {
        let did: String
        let handle: String
        let title: String
        let poster: URL?
        let viewers: Int?
        let activity: String?
    }

    static let shared = StreamplaceDirectoryCache()
    private var cached: [Stream]?
    private var expires: Date = .distantPast
    private var pending: Task<[Stream]?, Never>?

    func stream(for actor: String) async -> Stream? {
        let streams: [Stream]?
        if let cached, Date() < expires {
            streams = cached
        } else if let pending {
            streams = await pending.value
        } else {
            let task = Task { await Self.load() }
            pending = task
            streams = await task.value
            pending = nil
            if let streams {
                cached = streams
                expires = Date().addingTimeInterval(60)
            }
        }
        return streams?.first { $0.did == actor || $0.handle.caseInsensitiveCompare(actor) == .orderedSame }
    }

    nonisolated static func parse(_ data: Data) -> [Stream]? {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let items = object["streams"] as? [[String: Any]] else { return nil }
        var seen: Set<String> = []
        return items.compactMap { item in
            guard let author = item["author"] as? [String: Any],
                  let did = author["did"] as? String, did.hasPrefix("did:"),
                  seen.insert(did).inserted,
                  let record = item["record"] as? [String: Any],
                  record["endedAt"] == nil || record["endedAt"] is NSNull else { return nil }
            let handle = (author["handle"] as? String).flatMap { $0.isEmpty || $0 == "handle.invalid" ? nil : $0 } ?? did
            let title = (record["title"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            let count = (item["viewerCount"] as? [String: Any])?["count"]
            let activity = record["activity"] as? [String: Any]
            var components = URLComponents(string: "https://stream.place")
            components?.path = "/api/playback/\(did)/stream.jpg"
            return Stream(did: did, handle: handle, title: title.flatMap { $0.isEmpty ? nil : $0 } ?? handle,
                          poster: components?.url, viewers: ForgeDetailCache.commentCount(count),
                          activity: activity?["name"] as? String ?? activity?["label"] as? String)
        }
    }

    private static func load() async -> [Stream]? {
        guard let url = URL(string: "https://stream.place/xrpc/place.stream.live.getLiveUsers?limit=100") else { return nil }
        var request = URLRequest(url: url)
        request.timeoutInterval = 8
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { return nil }
        return parse(data)
    }
}
