import Foundation
import Testing
@testable import SocialWire

@Suite("Mac Streamplace viewer")
struct MacStreamTests {
    private let streamer = "did:plc:streamer"

    @Test func hostedEndpoints() throws {
        let data = Data(#"{"streams":[{"author":{"did":"did:plc:streamer"},"record":{}},{"author":{"did":"did:plc:bad/path"},"record":{}}]}"#.utf8)
        let channels = try #require(StreamplaceDirectoryCache.parse(data)).compactMap(MacStreamChannel.init)
        let channel = try #require(channels.first)
        #expect(channels.count == 1)
        #expect(channel.socket.absoluteString == "wss://stream.place/api/websocket/did:plc:streamer")
        #expect(channel.playlist.path == "/xrpc/place.stream.playback.getLivePlaylist")
        #expect(channel.playlist.host == "stream.place")
        #expect(URLComponents(url: channel.playlist, resolvingAgainstBaseURL: false)?.queryItems?.first?.value == streamer)
    }

    @Test func outgoingBoundsAndRecord() throws {
        let outgoing = try #require(MacStreamChat.Outgoing(input: " hello ", streamer: streamer))
        #expect(outgoing.record["text"] == .string("hello"))
        #expect(outgoing.record["$type"] == .string("place.stream.chat.message"))
        #expect(outgoing.record["streamer"] == .string(streamer))
        #expect(outgoing.key.count == 13)
        #expect(MacStreamChat.Outgoing(input: "   ", streamer: streamer) == nil)
        #expect(MacStreamChat.Outgoing(input: String(repeating: "a", count: 301), streamer: streamer) == nil)
        #expect(MacStreamChat.Outgoing(input: String(repeating: "👨‍👩‍👧‍👦", count: 200), streamer: streamer) == nil)
        #expect(MacStreamChat.Outgoing(input: String(repeating: "🙂", count: 300), streamer: streamer) != nil)
    }

    @Test func chatFiltersOrdersAndBoundsHistory() throws {
        func message(_ key: Int, target: String, text: String) -> JSONValue {
            .object([
                "$type": .string("place.stream.chat.defs#messageView"),
                "uri": .string("at://did:plc:alice/place.stream.chat.message/\(key)"),
                "author": .object(["did": .string("did:plc:alice"), "handle": .string("alice.test")]),
                "record": .object(["$type": .string("place.stream.chat.message"), "streamer": .string(target),
                                  "text": .string(text), "createdAt": .string(DateFormatters.string(from: Date(timeIntervalSince1970: Double(key))))])
            ])
        }
        var chat = MacStreamChat()
        var frames = (0...201).reversed().map { message($0, target: streamer, text: String($0)) }
        frames.append(message(201, target: streamer, text: "Replacement"))
        frames.append(message(202, target: "did:plc:other", text: "Wrong Stream"))
        frames.append(.object(["$type": .string("place.stream.livestream#viewerCount"), "count": .number(12)]))
        chat.receive(try JSONEncoder().encode(frames), streamer: streamer)
        chat.receive(Data("broken".utf8), streamer: streamer)
        #expect(chat.messages.count == 200)
        #expect(chat.messages.first?.text == "2")
        #expect(chat.messages.last?.text == "Replacement")
        #expect(chat.viewers == 12)
    }

    @Test("Only public HTTPS Streamplace origins are accepted", arguments: [
        "http://node.example.org", "https://localhost", "https://127.0.0.1", "https://foo.internal",
        "https://user:password@node.example.org", "https://node.example.org/path",
        "https://node.example.org?key=value", "https://node.example.org#fragment"
    ])
    func invalidNode(_ input: String) {
        #expect(MacStreamNode(input) == nil)
    }

    @Test func customNodeAndIngestProtocols() throws {
        let node = try #require(MacStreamNode(" HTTPS://LIVE.Example.org:443/ "))
        #expect(node.origin == "https://live.example.org")
        let channel = try #require(MacStreamChannel(viewer: streamer, node: node))
        #expect(channel.playlist.host == "live.example.org")
        #expect(channel.socket.absoluteString == "wss://live.example.org/api/websocket/did:plc:streamer")
        #expect(MacStreamNode.Ingest(type: "rtmps", url: "rtmps://node.example.org/live").valid)
        #expect(MacStreamNode.Ingest(type: "whip", url: "https://node.example.org/whip").valid)
        #expect(!MacStreamNode.Ingest(type: "whip", url: "http://node.example.org").valid)
        #expect(!MacStreamNode.Ingest(type: "rtmp", url: "rtmp://a:b@node.example.org").valid)
    }

    @Test func announcementOwnershipAndMetadata() throws {
        let start = Date(timeIntervalSince1970: 1700000000)
        var record = try MacStreamAnnouncement.details(title: " Hello ", tags: "tech, lang:en,tech", thumbnail: nil,
                                                       node: .hosted, viewer: streamer, existing: nil, now: start)
        #expect(record["title"] == .string("Hello"))
        #expect(record["tags"] == .array([.string("tech"), .string("lang:en")]))
        #expect(record["canonicalUrl"] == .string("https://stream.place/\(streamer)"))
        record["extension"] = .string("kept")
        let uri = "at://\(streamer)/place.stream.livestream/abc"
        let item = RepoRecord(uri: uri, cid: "cid", value: record)
        #expect(throws: (any Error).self) { try MacStreamAnnouncement(item, viewer: "did:plc:other") }
        let existing = try MacStreamAnnouncement(item, viewer: streamer)
        let edit = try MacStreamAnnouncement.details(title: "Updated", tags: "", thumbnail: nil,
                                                     node: .hosted, viewer: streamer, existing: existing, now: Date())
        #expect(edit["createdAt"] == record["createdAt"])
        #expect(edit["extension"] == record["extension"])
        let other = try #require(MacStreamNode("https://node.example.org"))
        #expect(throws: (any Error).self) {
            try MacStreamAnnouncement.details(title: "Updated", tags: "", thumbnail: nil,
                                              node: other, viewer: streamer, existing: existing, now: Date())
        }
        record["endedAt"] = .string(DateFormatters.string())
        let ended = try MacStreamAnnouncement(RepoRecord(uri: uri, cid: "new", value: record), viewer: streamer)
        #expect(throws: (any Error).self) {
            try MacStreamAnnouncement.details(title: "Updated", tags: "", thumbnail: nil,
                                              node: .hosted, viewer: streamer, existing: ended, now: Date())
        }
    }

    @Test func rejectInvalidAnnouncementFields() {
        for (title, tags) in [(" ", ""), (String(repeating: "a", count: 141), ""), ("Title", "invalid tag"),
                              ("Title", String(repeating: "a", count: 65)), ("Title", String(repeating: "a,", count: 11))] {
            #expect(throws: (any Error).self) {
                try MacStreamAnnouncement.details(title: title, tags: tags, thumbnail: nil,
                                                  node: .hosted, viewer: streamer, existing: nil, now: Date())
            }
        }
    }

    @Test("Stream key matches @atproto/crypto byte-for-byte")
    func streamKey() throws {
        // Public deterministic test vectors from Secp256k1Keypair.import and bytesToMultibase.
        let date = Date(timeIntervalSince1970: 1700000000)
        let key = try MacStreamKey(viewer: streamer, now: date, scalar: Data(1...32))
        let registration = key.registration
        #expect(registration.viewer == streamer)
        #expect(registration.key.count == 13)
        #expect(registration.record == [
            "$type": .string("place.stream.key"),
            "signingKey": .string("did:key:zQ3shWLyu8mc4GLnyzrxvWj9kJPijwGbjdrr3pZ8hacUYxawh"),
            "createdAt": .string(DateFormatters.string(from: date)),
            "createdBy": .string("The Social Wire")
        ])
        #expect(key.encoderSecret() == "z39NSSPzHrkShfgQ6nsujfruLawy1vo2d6nxyHCmQjnkvxFgBEY5ZSegq5MucP9Mmj")
        #expect(key.registration == registration)
    }

    @Test func streamKeyLeadingZeroesAndInvalidInputs() throws {
        var scalar = Data(repeating: 0, count: 32)
        #expect(throws: (any Error).self) { try MacStreamKey(viewer: streamer, scalar: scalar) }
        scalar[31] = 1
        let key = try MacStreamKey(viewer: streamer, scalar: scalar)
        #expect(key.encoderSecret() == "z1111111111111111111111111111111m1eny65XEsJ1fsMSjchHFP")
        #expect(key.registration.record["signingKey"] == .string("did:key:zQ3shVc2UkAfJCdc1TR8E66J85h48P43r93q8jGPkPpjF9Ef9"))
        #expect(throws: (any Error).self) { try MacStreamKey(viewer: "invalid", scalar: scalar) }
    }

    @Test func generatedStreamKeysAreIndependent() throws {
        let first = try MacStreamKey(viewer: streamer)
        let second = try MacStreamKey(viewer: streamer)
        #expect(first.registration.record["signingKey"] != second.registration.record["signingKey"])
    }

    @MainActor @Test("Stream registration recovers a lost reply without publishing the secret or writing twice")
    func registrationRetry() async throws {
        let key = try MacStreamKey(viewer: streamer)
        let registration = key.registration
        let existing = RepoRecord(uri: "at://\(streamer)/place.stream.key/\(registration.key)",
                                  cid: "test-cid", value: registration.record)
        let response = String(decoding: try JSONEncoder().encode(existing), as: UTF8.self)
        let transport = OAuthTestTransport([
            .init(status: 404, body: #"{"error":"RecordNotFound"}"#),
            .init(status: 502, body: #"{"error":"Unavailable"}"#),
            .init(status: 200, body: response),
            .init(status: 200, body: response)
        ])
        let store = OAuthTestSessionStore()
        let session = AuthSession(did: streamer, pdsURL: URL(string: "https://pds.example.test")!,
                                  tokenEndpoint: URL(string: "https://issuer.example.test/token")!, accessToken: "access",
                                  refreshToken: "refresh", tokenType: "DPoP",
                                  scope: ATProtoOAuthService.featureScopeCatalog, expiresAt: .distantFuture)
        let saved: [String: Any] = [
            "session": try JSONSerialization.jsonObject(with: JSONEncoder().encode(session)),
            "dpopPrivateKey": Data(repeating: 1, count: 32).base64EncodedString(),
            "clientID": ATProtoOAuthConfig.clientID
        ]
        store.set(try JSONSerialization.data(withJSONObject: saved).base64EncodedString(), for: "oauth.session.v2")
        let auth = ATProtoOAuthService(keychain: store, tokenTransport: { try await transport.send($0) })
        await auth.restoreSession()
        defer { auth.signOut() }
        let xrpc = XRPCClient(auth: auth, resolver: ATProtoResolver(), transport: { try await transport.send($0) })
        try await registration.publish(using: xrpc)
        try await registration.publish(using: xrpc)
        let requests = await transport.recordedRequests()
        #expect(requests.map { $0.httpMethod } == ["GET", "POST", "GET", "GET"])
        let body = try #require(requests.first(where: { $0.httpMethod == "POST" })?.httpBody)
        let fields = try JSONDecoder().decode([String: JSONValue].self, from: body)
        #expect(fields["record"] == .object(registration.record))
        #expect(fields["rkey"] == .string(registration.key))
        let containsSecret = String(decoding: body, as: UTF8.self).contains(key.encoderSecret())
        #expect(!containsSecret)
    }
}
