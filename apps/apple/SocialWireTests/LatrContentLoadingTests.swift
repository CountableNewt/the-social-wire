import Foundation
import Testing
@testable import SocialWire

@Suite("L@tr content loading")
@MainActor
struct LatrContentLoadingTests {
    private func fixture() async throws -> (ATProtoOAuthService, URLSession) {
        let store = OAuthTestSessionStore()
        let auth = ATProtoOAuthService(keychain: store)
        let session = AuthSession(did: "did:plc:latr-\(UUID().uuidString)",
            pdsURL: URL(string: "https://pds.example.test")!,
            tokenEndpoint: URL(string: "https://issuer.example/token")!,
            accessToken: "fixture-access", refreshToken: "fixture-refresh", tokenType: "DPoP",
            scope: ATProtoOAuthService.scopes, expiresAt: .distantFuture)
        let record: [String: Any] = [
            "session": try JSONSerialization.jsonObject(with: JSONEncoder().encode(session)),
            "dpopPrivateKey": Data(repeating: 1, count: 32).base64EncodedString(),
            "clientID": ATProtoOAuthConfig.clientID
        ]
        store.set(try JSONSerialization.data(withJSONObject: record).base64EncodedString(), for: "oauth.session.v2")
        await auth.restoreSession()
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [LatrContentURLProtocol.self]
        return (auth, URLSession(configuration: configuration))
    }

    @Test("Bookmark pages survive nonce challenges and preserve preview, tags, and archive state")
    func paginatedContent() async throws {
        let (auth, session) = try await fixture()
        defer { session.invalidateAndCancel(); auth.signOut() }
        let client = LatrGatewayClient(auth: auth, urlSession: session)
        var pageCounts: [Int] = []
        let rows = try await client.listBookmarks { pageCounts.append($0.count) }
        #expect(pageCounts == [1, 2])
        #expect(rows.count == 2)
        let active = try #require(rows.first { $0.state == "unread" })
        let archived = try #require(rows.first { $0.state == "archived" })
        #expect(active.title == "Saved Article")
        #expect(active.url?.absoluteString == "https://publisher.example/story")
        #expect(active.image == "https://publisher.example/image.jpg")
        #expect(active.tags == ["Reading"])
        #expect(archived.title == "Archived Article")
        #expect(archived.itemRkey == "at://did:plc:reader/community.lexicon.bookmarks.bookmark/archived")
    }

    @Test("A legacy migration failure does not hide existing saved or archived content")
    func migrationFailureStillLoadsContent() async throws {
        let (auth, session) = try await fixture()
        let model = SocialWireAppModel(authService: auth, latrURLSession: session, initialReaderListSource: .subscribed)
        defer { model.signOut(); session.invalidateAndCancel() }
        await model.refreshSavedLinks()
        #expect(model.savedLinks.map(\.title) == ["Saved Article"])
        #expect(model.archivedSavedLinks.map(\.title) == ["Archived Article"])
        #expect(model.errorMessage?.contains("MigrationUnavailable") == true)
    }
}
