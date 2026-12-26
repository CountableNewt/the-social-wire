import Foundation

struct MacStreamNode: Equatable {
    let origin: String
    static let hosted = MacStreamNode("https://stream.place")!

    init?(_ input: String) {
        guard var parts = URLComponents(string: input.trimmingCharacters(in: .whitespacesAndNewlines)),
              parts.scheme?.lowercased() == "https", parts.user == nil, parts.password == nil,
              parts.query == nil, parts.fragment == nil, ["", "/"].contains(parts.path),
              let host = parts.host?.lowercased(), host.contains("."),
              host.wholeMatch(of: /[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}/) != nil,
              !["localhost", "local", "test", "internal", "invalid"].contains(String(host.split(separator: ".").last ?? "")),
              (1...65535).contains(parts.port ?? 443) else { return nil }
        parts.path = ""
        parts.scheme = "https"
        parts.host = host
        if parts.port == 443 { parts.port = nil }
        guard let url = parts.url else { return nil }
        origin = url.absoluteString
    }

    struct Ingest: Decodable {
        let type: String
        let url: String

        var valid: Bool {
            let schemes = ["rtmp": "rtmp", "rtmps": "rtmps", "whip": "https"]
            guard let expected = schemes[type], let parts = URLComponents(string: url),
                  let host = parts.host, !host.isEmpty, parts.user == nil, parts.password == nil else { return false }
            return parts.scheme == expected
        }
    }

    func ingests() async throws -> [Ingest] {
        struct Response: Decodable { let ingests: [Ingest] }
        guard let url = URL(string: origin + "/xrpc/place.stream.ingest.getIngestUrls") else { throw URLError(.badURL) }
        let (data, response) = try await PDSNoRedirectSession.session.data(from: url)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw URLError(.badServerResponse)
        }
        let servers = try JSONDecoder().decode(Response.self, from: data).ingests
        guard !servers.isEmpty, servers.allSatisfy(\.valid) else {
            throw SocialWireError.badResponse("This node returned invalid ingest settings.")
        }
        return servers
    }
}
