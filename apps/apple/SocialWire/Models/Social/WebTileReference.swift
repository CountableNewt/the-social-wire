import Foundation

/// Reference to an upstream DASL Web Tile (`ing.dasl.masl`) record.
struct WebTileReference: Hashable, Sendable {
    static let collection = "ing.dasl.masl"

    let uri: String
    let cid: String?

    init(uri: String, cid: String? = nil) {
        self.uri = uri
        self.cid = cid
    }

    /// Parses an `ing.dasl.masl` AT-URI or `https://appmosphe.re/@<actor>/<rkey>` URL.
    static func parse(_ raw: String, cid: String? = nil) -> WebTileReference? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.count <= 2048 else { return nil }
        let normalizedCID = cid?.trimmingCharacters(in: .whitespacesAndNewlines)
        let validCID = (normalizedCID?.isEmpty == false) ? normalizedCID : nil

        if trimmed.hasPrefix("at://") {
            let rest = trimmed.dropFirst("at://".count)
            let parts = rest.split(separator: "/", omittingEmptySubsequences: false)
            guard parts.count == 3,
                  parts[1] == Substring(collection),
                  isValidRepoToken(String(parts[0])),
                  isValidRKey(String(parts[2])) else {
                return nil
            }
            return WebTileReference(
                uri: "at://\(parts[0])/\(collection)/\(parts[2])",
                cid: validCID
            )
        }

        guard let components = URLComponents(string: trimmed),
              components.scheme?.lowercased() == "https",
              components.user == nil, components.password == nil,
              let host = components.host?.lowercased(),
              host == "appmosphe.re" || host == "www.appmosphe.re" else {
            return nil
        }

        let segments = components.path
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            .split(separator: "/")
            .map(String.init)
        guard segments.count == 2,
              segments[0].hasPrefix("@") else {
            return nil
        }
        let repo = String(segments[0].dropFirst())
        let rkey = segments[1]
        guard isValidRepoToken(repo), isValidRKey(rkey) else { return nil }
        return WebTileReference(uri: "at://\(repo)/\(collection)/\(rkey)", cid: validCID)
    }

    /// Extracts `record.embed.external.tile` (or `recordWithMedia.media.external.tile`) from raw AppView JSON.
    static func fromExternalRecordEmbed(_ recordEmbed: [String: JSONValue]?) -> WebTileReference? {
        guard let recordEmbed else { return nil }
        if let tile = recordEmbed["external"]?.object?["tile"]?.object,
           let uri = tile["uri"]?.string,
           let parsed = parse(uri, cid: tile["cid"]?.string) {
            return parsed
        }
        if let tile = recordEmbed["media"]?.object?["external"]?.object?["tile"]?.object,
           let uri = tile["uri"]?.string,
           let parsed = parse(uri, cid: tile["cid"]?.string) {
            return parsed
        }
        return nil
    }

    /// Extracts a directly quoted `ing.dasl.masl` record from raw AppView embed/record JSON.
    static func fromQuotedRecordEmbed(
        embed: [String: JSONValue]?,
        recordEmbed: [String: JSONValue]?
    ) -> WebTileReference? {
        if let rec = embed?["record"]?.object {
            let inner = rec["record"]?.object ?? rec
            if let uri = inner["uri"]?.string,
               let parsed = parse(uri, cid: inner["cid"]?.string) {
                return parsed
            }
        }
        if let rec = recordEmbed?["record"]?.object {
            let inner = rec["record"]?.object ?? rec
            if let uri = inner["uri"]?.string,
               let parsed = parse(uri, cid: inner["cid"]?.string) {
                return parsed
            }
        }
        return nil
    }

    func fallbackURL(externalURI: URL? = nil) -> URL {
        if let externalURI,
           externalURI.scheme?.lowercased() == "https",
           externalURI.user == nil, externalURI.password == nil {
            return externalURI
        }
        let rest = uri.dropFirst("at://".count)
        let parts = rest.split(separator: "/", omittingEmptySubsequences: false)
        if parts.count == 3 {
            let repo = String(parts[0]).addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? String(parts[0])
            let rkey = String(parts[2]).addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? String(parts[2])
            if let url = URL(string: "https://appmosphe.re/@\(repo)/\(rkey)") {
                return url
            }
        }
        return URL(string: "https://appmosphe.re/")!
    }

    private static func isValidRepoToken(_ repo: String) -> Bool {
        guard !repo.isEmpty, repo.count <= 256 else { return false }
        if repo.rangeOfCharacter(from: .whitespacesAndNewlines) != nil { return false }
        if repo.contains("/") || repo.contains("?") || repo.contains("#") || repo.contains("@") {
            return false
        }
        return repo.hasPrefix("did:") || repo.contains(".")
    }

    private static func isValidRKey(_ rkey: String) -> Bool {
        guard !rkey.isEmpty, rkey.count <= 512, rkey != ".", rkey != ".." else { return false }
        return rkey.unicodeScalars.allSatisfy { scalar in
            let v = scalar.value
            return (v >= 97 && v <= 122) || (v >= 65 && v <= 90) || (v >= 48 && v <= 57) ||
                v == 46 || v == 45 || v == 95 || v == 126 || v == 58
        }
    }
}
