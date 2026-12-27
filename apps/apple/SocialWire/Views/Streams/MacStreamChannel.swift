import Foundation

struct MacStreamChannel: Identifiable {
    let stream: StreamplaceDirectoryCache.Stream
    let url: URL
    let playlist: URL
    let socket: URL

    var id: String { stream.did }

    init?(_ stream: StreamplaceDirectoryCache.Stream) {
        guard Self.validDID(stream.did),
              let url = URL(string: "https://stream.place/\(stream.did)"),
              let playlist = ExternalMediaURL.streamplacePlaylist(url),
              let socket = URL(string: "wss://stream.place/api/websocket/\(stream.did)") else { return nil }
        self.stream = stream
        self.url = url
        self.playlist = playlist
        self.socket = socket
    }

    init?(viewer: String, node: MacStreamNode) {
        guard Self.validDID(viewer), let url = URL(string: node.origin + "/" + viewer),
              var playlist = URLComponents(string: node.origin + "/xrpc/place.stream.playback.getLivePlaylist"),
              var socket = URLComponents(string: node.origin + "/api/websocket/" + viewer) else { return nil }
        playlist.queryItems = [URLQueryItem(name: "streamer", value: viewer)]
        socket.scheme = "wss"
        guard let playlistURL = playlist.url, let socketURL = socket.url else { return nil }
        self.stream = .init(did: viewer, handle: viewer, title: "Livestream Preview", poster: nil, viewers: nil, activity: nil)
        self.url = url
        self.playlist = playlistURL
        self.socket = socketURL
    }

    static func validDID(_ did: String) -> Bool {
        did.wholeMatch(of: /did:(plc|web):([A-Za-z0-9._:-]|%[0-9a-fA-F]{2})+/) != nil
    }

    static func live() async throws -> [Self] {
        let endpoint = URL(string: "https://stream.place/xrpc/place.stream.live.getLiveUsers?limit=100")!
        let (data, response) = try await URLSession.shared.data(for: URLRequest(url: endpoint, timeoutInterval: 10))
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              let streams = StreamplaceDirectoryCache.parse(data) else { throw URLError(.badServerResponse) }
        return streams.compactMap(Self.init)
    }
}
