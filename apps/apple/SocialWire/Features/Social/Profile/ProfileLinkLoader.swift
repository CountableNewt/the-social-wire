import Foundation

enum ProfileLinkLoader {
    struct Link: Identifiable, Sendable {
        let id: String
        let destination: URL
        let title: String?
        let iconURL: URL?
    }

    struct Reference: Sendable {
        let uri: String
        let cid: String
    }

    typealias Fetch = @Sendable (String, String) async throws -> Data

    static func references(from data: Data, did: String) -> [Reference] {
        guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              root["uri"] as? String == "at://\(did)/app.bsky.actor.profile/self",
              validCID(root["cid"] as? String),
              let value = root["value"] as? [String: Any],
              value["$type"] as? String == "app.bsky.actor.profile",
              let entries = value["links"] as? [[String: Any]] else { return [] }
        let prefix = "at://\(did)/app.bsky.actor.link/"
        var seen = Set<String>()
        return entries.prefix(10).compactMap { entry in
            guard let uri = entry["uri"] as? String, uri.hasPrefix(prefix),
                  let cid = entry["cid"] as? String, validCID(cid),
                  seen.insert(uri).inserted else { return nil }
            let key = String(uri.dropFirst(prefix.count))
            guard key != ".", key != "..",
                  key.range(of: #"^[A-Za-z0-9._~:-]{1,512}$"#, options: .regularExpression) != nil else { return nil }
            return Reference(uri: uri, cid: cid)
        }
    }

    static func load(profileData: Data, did: String, pds: URL, fetch: @escaping Fetch) async -> [Link] {
        let references = references(from: profileData, did: did)
        return await withTaskGroup(of: (Int, Link?).self) { group in
            for (index, reference) in references.enumerated() {
                group.addTask {
                    guard let data = try? await fetch(reference.uri, reference.cid) else { return (index, nil) }
                    return (index, parse(data, reference: reference, did: did, pds: pds))
                }
            }
            var results: [Int: Link] = [:]
            for await (index, link) in group {
                if let link { results[index] = link }
            }
            return results.keys.sorted().compactMap { results[$0] }
        }
    }

    static func parse(_ data: Data, reference: Reference, did: String, pds: URL) -> Link? {
        guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              root["uri"] as? String == reference.uri, root["cid"] as? String == reference.cid,
              let value = root["value"] as? [String: Any],
              value["$type"] as? String == "app.bsky.actor.link",
              let rawURL = value["url"] as? String, let url = URL(string: rawURL),
              url.scheme?.lowercased() == "https", url.host != nil, url.user == nil, url.password == nil,
              let createdAt = value["createdAt"] as? String,
              (try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(createdAt)) != nil ||
              (try? Date.ISO8601FormatStyle().parse(createdAt)) != nil else { return nil }
        let title: String?
        if let raw = value["title"] {
            guard let name = raw as? String, name.count <= 40, name.utf8.count <= 320 else { return nil }
            let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
            title = trimmed.isEmpty ? nil : trimmed
        } else {
            title = nil
        }
        var iconURL: URL?
        if let raw = value["icon"] {
            guard let blob = raw as? [String: Any], blob["$type"] as? String == "blob",
                  let ref = blob["ref"] as? [String: Any], let cid = ref["$link"] as? String, validCID(cid),
                  let mime = blob["mimeType"] as? String, ["image/png", "image/jpeg", "image/webp"].contains(mime),
                  let size = blob["size"] as? Int, (0...100_000).contains(size),
                  var components = URLComponents(url: pds, resolvingAgainstBaseURL: false) else { return nil }
            components.path = "/xrpc/com.atproto.sync.getBlob"
            components.queryItems = [URLQueryItem(name: "did", value: did), URLQueryItem(name: "cid", value: cid)]
            iconURL = components.url
        }
        return Link(id: reference.uri, destination: url, title: title, iconURL: iconURL)
    }

    private static func validCID(_ value: String?) -> Bool {
        guard let value, (10...256).contains(value.utf8.count) else { return false }
        return value.range(of: #"^[A-Za-z0-9]+$"#, options: .regularExpression) != nil
    }
}
