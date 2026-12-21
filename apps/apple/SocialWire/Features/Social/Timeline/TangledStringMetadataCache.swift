import Feeds
import Foundation

actor TangledStringMetadataCache {
    private var values: [URL: TangledStringEmbedMetadata] = [:]
    private var tasks: [URL: Task<TangledStringEmbedMetadata?, Never>] = [:]

    func metadata(for url: URL) async -> TangledStringEmbedMetadata? {
        if let value = values[url] { return value }
        if let task = tasks[url] { return await task.value }

        let task = Task { await Self.load(url) }
        tasks[url] = task
        let value = await task.value
        tasks[url] = nil
        if let value { values[url] = value }
        return value
    }

    nonisolated static func reference(_ url: URL) -> (actor: String, rkey: String)? {
        guard url.scheme?.lowercased() == "https", url.user == nil, url.password == nil,
              ["tangled.org", "www.tangled.org", "tangled.sh", "www.tangled.sh"].contains(url.host?.lowercased() ?? "") else { return nil }
        let parts = url.pathComponents.filter { $0 != "/" }
        guard parts.count == 3 else { return nil }
        let actorPart: String
        if parts[0] == "strings" { actorPart = parts[1] }
        else if parts[1] == "strings" { actorPart = parts[0] }
        else { return nil }
        guard let decodedActor = actorPart.removingPercentEncoding,
              let rkey = parts[2].removingPercentEncoding else { return nil }
        let actor = decodedActor.hasPrefix("@") ? String(decodedActor.dropFirst()) : decodedActor
        guard actor.range(of: #"^(did:(plc|web):[a-zA-Z0-9._:%-]+|[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+)$"#, options: .regularExpression) != nil,
              rkey.range(of: #"^[a-zA-Z0-9._~:-]{1,128}$"#, options: .regularExpression) != nil else { return nil }
        return (actor, rkey)
    }

    private static func load(_ url: URL) async -> TangledStringEmbedMetadata? {
        guard let reference = Self.reference(url),
              let did = try? await ATProtoPublicRepository.resolveDID(for: reference.actor) else { return nil }
        var record: [String: Any]?
        let collections = ["org.tangled.snippet.string", "sh.tangled.string"]
        for collection in collections {
            var components = URLComponents(string: "https://api.tangled.org/xrpc/org.tangled.string.getString")
            components?.queryItems = [URLQueryItem(name: "uri", value: "at://\(did)/\(collection)/\(reference.rkey)")]
            guard let url = components?.url,
                  let (data, response) = try? await URLSession.shared.data(from: url),
                  let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let value = object["value"] as? [String: Any] else { continue }
            record = value
            break
        }
        for collection in collections where record == nil {
            guard let data = try? await ATProtoPublicRepository.record(uri: "at://\(did)/\(collection)/\(reference.rkey)"),
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let value = object["value"] as? [String: Any] else { continue }
            record = value
            break
        }
        guard let value = record, let contents = value["contents"] as? String else { return nil }

        let profile = await profile(for: did)
        return TangledStringEmbedMetadata(
            contents: contents,
            filename: value["filename"] as? String ?? reference.rkey,
            description: value["description"] as? String,
            authorName: profile?.name,
            authorAvatarURL: profile?.avatar
        )
    }

    private static func profile(for did: String) async -> (name: String, avatar: URL?)? {
        var components = URLComponents(string: "https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile")!
        components.queryItems = [URLQueryItem(name: "actor", value: did)]
        guard let url = components.url,
              let (data, response) = try? await URLSession.shared.data(from: url),
              let http = response as? HTTPURLResponse,
              200..<300 ~= http.statusCode,
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let name = object["displayName"] as? String ?? object["handle"] as? String else {
            return nil
        }
        return (name, (object["avatar"] as? String).flatMap(URL.init(string:)))
    }
}
