import Foundation
import Testing
@testable import SocialWire

@Suite("Profile Editing and Native Analytics")
@MainActor
struct ProfileAndAnalyticsTests {
    private actor Recorder {
        var writes: [[String: JSONValue]] = []
        func send(_ request: URLRequest) throws -> (Data, URLResponse) {
            let url = try #require(request.url)
            #expect(request.value(forHTTPHeaderField: "DPoP") != nil)
            var body = #"{"uri":"at://did:plc:profile/app.bsky.actor.profile/self","cid":"original-cid","value":{"$type":"app.bsky.actor.profile","displayName":"Before","description":"Bio","pinnedPost":{"uri":"at://pinned","cid":"pinned-cid"},"avatar":{"ref":{"$link":"avatar-cid"}}}}"#
            if request.httpMethod == "POST" {
                writes.append(try JSONDecoder().decode([String: JSONValue].self, from: #require(request.httpBody)))
                body = #"{"uri":"at://did:plc:profile/app.bsky.actor.profile/self","cid":"new-cid"}"#
            }
            return (Data(body.utf8), try #require(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)))
        }
    }

    private func auth() async throws -> ATProtoOAuthService {
        let store = OAuthTestSessionStore()
        let auth = ATProtoOAuthService(keychain: store)
        let session = AuthSession(did: "did:plc:profile", pdsURL: URL(string: "https://pds.example.test")!,
            tokenEndpoint: URL(string: "https://issuer.example/token")!, accessToken: "fixture-access",
            refreshToken: "fixture-refresh", tokenType: "DPoP", scope: ATProtoOAuthService.scopes, expiresAt: .distantFuture)
        let record: [String: Any] = [
            "session": try JSONSerialization.jsonObject(with: JSONEncoder().encode(session)),
            "dpopPrivateKey": Data(repeating: 1, count: 32).base64EncodedString(),
            "clientID": ATProtoOAuthConfig.clientID
        ]
        store.set(try JSONSerialization.data(withJSONObject: record).base64EncodedString(), for: "oauth.session.v2")
        await auth.restoreSession()
        return auth
    }

    @Test("Profile writes preserve unknown fields and use the original CID for conflict detection")
    func profileWrite() async throws {
        let auth = try await auth()
        let recorder = Recorder()
        let app = SocialWireAppModel(authService: auth, xrpcTransport: { try await recorder.send($0) }, initialReaderListSource: .subscribed)
        defer { app.signOut() }
        let editor = ProfileEditorModel()
        await editor.load(appModel: app, did: "did:plc:profile")
        #expect(editor.isLoaded)
        editor.displayName = "After"
        editor.bio = ""
        #expect(await editor.save(appModel: app, did: "did:plc:profile", images: [:], removedImages: []))
        let write = try #require(await recorder.writes.first)
        #expect(write["swapRecord"] == .string("original-cid"))
        let value = try #require(write["record"]?.object)
        #expect(value["displayName"] == .string("After"))
        #expect(value["description"] == nil)
        #expect(value["pinnedPost"]?.object?["cid"] == .string("pinned-cid"))
        #expect(value["avatar"]?.object?["ref"]?.object?["$link"] == .string("avatar-cid"))
    }

    @Test("Signing out prevents a profile write from an already-open editor")
    func profileAccountChange() async throws {
        let auth = try await auth()
        let recorder = Recorder()
        let app = SocialWireAppModel(authService: auth, xrpcTransport: { try await recorder.send($0) }, initialReaderListSource: .subscribed)
        let editor = ProfileEditorModel()
        await editor.load(appModel: app, did: "did:plc:profile")
        app.signOut()
        #expect(!(await editor.save(appModel: app, did: "did:plc:profile", images: [:], removedImages: [])))
        #expect(await recorder.writes.isEmpty)
    }

    @Test("Invalid profile text and unsafe website URLs are rejected before writing")
    func profileValidation() throws {
        for (name, website) in [(String(repeating: "a", count: 65), ""), ("Name", "javascript:alert(1)"), ("Name", "https://user:password@example.com")] {
            #expect(throws: (any Error).self) {
                try ProfileEditorModel.editedRecord([:], displayName: name, bio: "", pronouns: "", website: website)
            }
        }
    }

    @Test("Loads only pinned profile links in order and checks record identity")
    func pinnedProfileLinks() async throws {
        let did = "did:plc:example"
        let first = "at://\(did)/app.bsky.actor.link/first"
        let second = "at://\(did)/app.bsky.actor.link/second"
        let cid = "bafyreiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
        let profile = try JSONSerialization.data(withJSONObject: [
            "uri": "at://\(did)/app.bsky.actor.profile/self", "cid": cid,
            "value": ["$type": "app.bsky.actor.profile", "links": [
                ["uri": first, "cid": cid], ["uri": second, "cid": cid],
                ["uri": first, "cid": cid],
                ["uri": "at://did:plc:other/app.bsky.actor.link/nope", "cid": cid]
            ]]
        ])
        let pds = try #require(URL(string: "https://pds.example"))
        let links = await ProfileLinkLoader.load(profileData: profile, did: did, pds: pds) { uri, requestedCID in
            #expect(requestedCID == cid)
            let body: [String: Any] = ["uri": uri, "cid": cid,
                "value": ["$type": "app.bsky.actor.link", "url": uri == first ? "https://one.example" : "https://two.example",
                          "title": uri == first ? "First" : "Second", "createdAt": "2026-12-10T12:00:00Z"]]
            return try JSONSerialization.data(withJSONObject: body)
        }
        #expect(links.map(\.id) == [first, second])
        #expect(links.map(\.title) == ["First", "Second"])
    }

    @Test("Rejects changed records and unsafe profile links")
    func invalidPinnedProfileLinks() throws {
        let did = "did:plc:example"
        let uri = "at://\(did)/app.bsky.actor.link/site"
        let cid = "bafyreiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
        let reference = ProfileLinkLoader.Reference(uri: uri, cid: cid)
        let pds = try #require(URL(string: "https://pds.example"))
        for (recordCID, destination) in [("bafyreidifferentdifferentdifferent", "https://example.com"), (cid, "http://example.com"), (cid, "https://user@example.com")] {
            let data = try JSONSerialization.data(withJSONObject: ["uri": uri, "cid": recordCID,
                "value": ["$type": "app.bsky.actor.link", "url": destination, "createdAt": "2026-12-10T12:00:00Z"]])
            #expect(ProfileLinkLoader.parse(data, reference: reference, did: did, pds: pds) == nil)
        }
    }

    @Test("Analytics requests decode missing metrics without treating them as zero and clear on logout")
    func analyticsContract() async throws {
        let auth = try await auth()
        defer { auth.signOut() }
        let gateway = SocialWireGatewayClient(auth: auth, transport: { request in
            let url = try #require(request.url)
            #expect(request.value(forHTTPHeaderField: "Authorization") == "DPoP fixture-access")
            #expect(request.value(forHTTPHeaderField: "DPoP") != nil)
            let body: String
            switch url.path {
            case "/v1/analytics/refresh":
                #expect(request.httpMethod == "POST")
                #expect(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.contains(URLQueryItem(name: "days", value: "7")) == true)
                body = #"{"totals":{"engagement":null,"tracking":{"impressions":0,"views":2,"outboundClicks":0,"ctr":null}},"series":[{"day":"2026-11-26","views":2,"likes":null}],"coverage":{"inventoryComplete":false,"snapshotStart":null,"trackingStart":null}}"#
            case "/v1/analytics/bluesky":
                body = #"{"profile":{"followers":null,"following":3,"posts":5},"activity":null,"topPosts":[],"coverage":{"feedComplete":false,"feedAvailable":false}}"#
            case "/v1/analytics/publications":
                body = #"{"publications":[],"inventoryComplete":true}"#
            default:
                Issue.record("Unexpected analytics endpoint: \(url.path)")
                body = "{}"
            }
            return (Data(body.utf8), try #require(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)))
        })
        let model = AnalyticsModel()
        await model.load(gateway: gateway, auth: auth, days: 7, refresh: true)
        #expect(model.errors.isEmpty)
        #expect(model.summary?.series.first?.views == 2)
        #expect(model.summary?.series.first?.likes == nil)
        #expect(model.bluesky?.profile.followers == nil)
        #expect(model.publications?.publications.isEmpty == true)
        auth.signOut()
        await model.load(gateway: gateway, auth: auth, days: 7)
        #expect(model.summary == nil)
        #expect(model.bluesky == nil)
        #expect(!model.isLoading)
    }
}
