import Feeds
import Foundation
import Testing
@testable import SocialWire

@Suite("SocialWireGatewayClient")
@MainActor
struct SocialWireGatewayClientTests {
    @Test("Visible link cards request only their matching rich embed", arguments: [
        ("https://host.example/b/publisher/story", "article"),
        ("https://host.example/strings/actor/key", "article"),
        ("https://tangled.org/strings/author.test/key", "tangled"),
        ("https://tangled.sh/strings/author.test/key", "tangled"),
        ("https://www.tangled.org/@author.test/strings/key", "tangled"),
        ("https://atmo.rsvp/p/author/e/event", "event"),
        ("https://host.example/animated.gif", "none"),
        ("https://tangled.org/author.test/repository", "none"),
        ("https://tangled.org/author.test/repository/issues/42", "none"),
        ("https://youtu.be/abcdefghijk", "none")
    ])
    func visibleCardRouting(url: String, expected: String) async throws {
        let link = try #require(URL(string: url))
        let embed = TimelineExternalEmbed(uri: link, title: "Original title", description: "")
        let calls = EmbedProviderCalls()
        let result = await SocialServicesFactory.resolveExternalEmbed(embed, article: { _ in
            await calls.record("article")
            return nil
        }, tangled: { _ in
            await calls.record("tangled")
            return nil
        }, event: { _ in
            await calls.record("event")
            return nil
        })
        #expect(await calls.providers == (expected == "none" ? [] : [expected]))
        #expect(result == embed)
    }

    @Test("Hides only the embedded link and preserves other facet byte offsets")
    func embeddedLinkText() throws {
        let text = "👋 https://example.com/story hello #swift"
        let link = "https://example.com/story"
        let linkStart = "👋 ".utf8.count
        let tagStart = "👋 https://example.com/story hello ".utf8.count
        let facets: [TimelineFacet] = [
            .init(byteStart: linkStart, byteEnd: linkStart + link.utf8.count, features: [.link(uri: link)]),
            .init(byteStart: tagStart, byteEnd: tagStart + "#swift".utf8.count, features: [.tag("swift")])
        ]
        let result = EmbeddedLinkText.removingLink(to: try #require(URL(string: link)), from: text, facets: facets)
        #expect(result.text == "👋  hello #swift")
        #expect(result.facets.count == 1)
        #expect(result.facets[0].byteStart == "👋  hello ".utf8.count)
        #expect(result.facets[0].features == [.tag("swift")])
    }

    @Test("Keeps unrelated links and removes trailing blank lines")
    func embeddedLinkBoundaries() throws {
        let link = "https://example.com/story"
        let text = "Thoughts\n\n" + link
        let facet = TimelineFacet(byteStart: "Thoughts\n\n".utf8.count, byteEnd: text.utf8.count, features: [.link(uri: link)])
        let removed = EmbeddedLinkText.removingLink(to: try #require(URL(string: link)), from: text, facets: [facet])
        #expect(removed.text == "Thoughts")
        #expect(removed.facets.isEmpty)
        let retained = EmbeddedLinkText.removingLink(to: try #require(URL(string: "https://other.example")), from: text, facets: [facet])
        #expect(retained.text == text)
        #expect(retained.facets == [facet])
    }

    private actor EmbedProviderCalls {
        private(set) var providers: [String] = []
        func record(_ provider: String) { providers.append(provider) }
    }

    @Test("Timeline article cards use the verified publication for a shared alias")
    func timelineArticleAlias() async throws {
        let alias = try #require(URL(string: "https://host.example/b/publisher/story"))
        let article = try JSONDecoder().decode(StandardSiteSocialEmbed.self, from: Data("""
            {"documentUri":"at://did:plc:author/site.standard.document/story",
             "publicationUri":"at://did:plc:author/site.standard.publication/blog",
             "publicationName":"Author's Blog","publicationUrl":"https://publisher.example",
             "publicationIconUrl":"https://publisher.example/icon.png","articleUrl":"https://publisher.example/story",
             "title":"A Story","authorDid":"did:plc:author",
             "theme":{"background":"#123456","foreground":"#ffffff"}}
            """.utf8))
        let resolution = await StandardSiteMetadataModel.classify(articleURL: alias) { url in
            #expect(url == alias)
            return article
        } profile: { actor in
            #expect(actor == article.authorDid)
            return Data(#"{"displayName":"Author","handle":"author.test"}"#.utf8)
        }
        guard case .standardSite(let metadata) = resolution else {
            Issue.record("Verified article should produce a rich card")
            return
        }
        #expect(metadata.documentURI == article.documentUri)
        #expect(metadata.publicationURL == article.publicationUrl)
        #expect(metadata.logoURL == article.publicationIconUrl)
        #expect(metadata.authorName == "Author")
        #expect(article.theme?.background == "#123456")
        #expect(article.theme?.foreground == "#ffffff")
    }

    @Test("Timeline article verification preserves ordinary and transient responses")
    func timelineArticleFailures() async throws {
        let url = try #require(URL(string: "https://publisher.example/story"))
        for temporary in [false, true] {
            let resolution = await StandardSiteMetadataModel.classify(articleURL: url) { _ in
                if temporary { throw URLError(.timedOut) }
                return nil
            } profile: { _ in
                Issue.record("Unverified articles should skip profile lookup")
                return Data()
            }
            switch (temporary, resolution) {
            case (false, .ordinaryLink), (true, .unavailable): break
            default: Issue.record("Incorrect verification outcome")
            }
        }
    }

    @Test("Only Space read history confirmation allows the full server verification deadline")
    func spaceReadHistoryConfirmationTimeout() async throws {
        let store = OAuthTestSessionStore()
        let auth = ATProtoOAuthService(keychain: store)
        let session = AuthSession(did: "did:plc:viewer", pdsURL: URL(string: "https://pds.example.test")!,
            tokenEndpoint: URL(string: "https://issuer.example.test/token")!, accessToken: "fixture-access",
            refreshToken: "fixture-refresh", tokenType: "DPoP", scope: "atproto", expiresAt: .distantFuture)
        let record: [String: Any] = [
            "session": try JSONSerialization.jsonObject(with: JSONEncoder().encode(session)),
            "dpopPrivateKey": Data(repeating: 1, count: 32).base64EncodedString(),
            "clientID": ATProtoOAuthConfig.clientID,
        ]
        store.set(try JSONSerialization.data(withJSONObject: record).base64EncodedString(), for: "oauth.session.v2")
        await auth.restoreSession()

        let transport = OAuthTestTransport([.init(status: 200, body: "{}"), .init(status: 200, body: "{}")])
        let gateway = SocialWireGatewayClient(auth: auth, transport: { try await transport.send($0) })
        let _: [String: String] = try await gateway.pdsReadStateRequest("confirmSpaceReadState", body: Data("{}".utf8))
        let _: [String: String] = try await gateway.pdsReadStateRequest("confirmReadState", body: Data("{}".utf8))
        let requests = await transport.recordedRequests()
        #expect(requests.map { $0.url?.path } == [SocialWireXRPCMethod.confirmSpaceReadState, SocialWireXRPCMethod.confirmReadState])
        #expect(requests.map(\.timeoutInterval) == [255, URLRequest(url: session.pdsURL).timeoutInterval])
    }

    @Test("Reader and list actions delegate private configuration while recovery stays reachable")
    func privateConfigurationPaths() {
        for path in ["/v1/appview/bootstrap-stream", "/v1/lists", "/v1/lists/refresh",
                     SocialWireXRPCMethod.getSidebar, SocialWireXRPCMethod.getReadAgeOptions,
                     SocialWireXRPCMethod.markReadBefore, SocialWireXRPCMethod.markAllRead,
                     SocialWireXRPCMethod.prepareReadState] {
            #expect(SocialWireGatewayClient.needsConfigurationDelegation(path: path))
        }
        for path in [SocialWireXRPCMethod.getReadStateStatus, SocialWireXRPCMethod.exportReadState,
                     SocialWireXRPCMethod.confirmReadState, SocialWireXRPCMethod.beginSpaceReadState,
                     SocialWireXRPCMethod.confirmSpaceReadState, "/v1/analytics/summary"] {
            #expect(!SocialWireGatewayClient.needsConfigurationDelegation(path: path))
        }
    }

    @Test("Post-write preference reads bypass both gateway and conditional caches")
    func postWritePreferencesRequireFreshSnapshot() {
        let request = SocialWireGatewayClient.preferencesSyncRequest(
            ifNoneMatch: "\"previous-revision\"",
            forceRefresh: true
        )
        #expect(request.query["fresh"] == "true")
        #expect(request.ifNoneMatch == nil)
    }

    @Test("Ordinary preference reads retain conditional cache validation")
    func ordinaryPreferencesKeepConditionalCache() {
        let request = SocialWireGatewayClient.preferencesSyncRequest(
            ifNoneMatch: "\"current-revision\"",
            forceRefresh: false
        )
        #expect(request.query.isEmpty)
        #expect(request.ifNoneMatch == "\"current-revision\"")
    }

    @Test("Read-age snapshots stream before completion and replace prior counts")
    func readAgeSnapshotsStreamProgressively() async throws {
        let (stream, continuation) = AsyncThrowingStream<String, Error>.makeStream()
        continuation.yield(#"{"type":"options","referenceDay":"2026-09-07","options":[{"days":7,"before":"2026-08-31T05:00:00Z","count":2}]}"#)
        var snapshots: [[FeedReadAgeOption]] = []
        let response = try await FeedReadAgeStreamEvent.consume(stream) { options in
            snapshots.append(options)
            if snapshots.count == 1 {
                // No next event exists until the first snapshot is delivered to the menu.
                continuation.yield(#"{"type":"options","referenceDay":"2026-09-07","options":[{"days":7,"before":"2026-08-31T05:00:00Z","count":5}]}"#)
            } else {
                continuation.yield(#"{"type":"done"}"#)
                continuation.finish()
            }
        }
        #expect(snapshots.map { $0[0].count } == [2, 5])
        #expect(response.options[0].count == 5)
        #expect(response.options[0].title == "1 Week")
    }

    @Test("Read-age partial responses require a terminal done event")
    func readAgeTruncationFails() async {
        let stream = AsyncThrowingStream<String, Error> { continuation in
            continuation.yield(#"{"type":"options","referenceDay":"2026-09-07","options":[]}"#)
            continuation.finish()
        }
        await #expect(throws: (any Error).self) {
            try await FeedReadAgeStreamEvent.consume(stream) { _ in }
        }
    }

    @Test("Read-age server errors fail even after options arrive")
    func readAgeTerminalErrorFails() async {
        let stream = AsyncThrowingStream<String, Error> { continuation in
            continuation.yield(#"{"type":"options","referenceDay":"2026-09-07","options":[]}"#)
            continuation.yield(#"{"type":"error","message":"Read query failed"}"#)
            continuation.finish()
        }
        await #expect(throws: (any Error).self) {
            try await FeedReadAgeStreamEvent.consume(stream) { _ in }
        }
    }

    @Test("Read-age done without options fails")
    func readAgeMissingSnapshotFails() async {
        let stream = AsyncThrowingStream<String, Error> { continuation in
            continuation.yield(#"{"type":"done"}"#)
            continuation.finish()
        }
        await #expect(throws: (any Error).self) {
            try await FeedReadAgeStreamEvent.consume(stream) { _ in }
        }
    }

    @Test("Link preview metadata decodes and builds a card from verified article text")
    func linkPreviewMetadataBuildsComposerCard() async throws {
        let data = Data("""
        {"url":"https://blog.example/post","title":"Real Title","description":"Real summary",
         "image":"http://blog.example/og.png","siteName":"Blog",
         "documentUri":"at://did:plc:bob/site.standard.document/post"}
        """.utf8)
        let metadata = try JSONDecoder().decode(ComposerLinkPreviewMetadata.self, from: data)
        #expect(metadata.documentUri == "at://did:plc:bob/site.standard.document/post")
        #expect(metadata.secureImage == nil)
        let url = try #require(URL(string: "https://blog.example/post"))
        let preview = await ComposerLinkPreviewResolver.resolve(url, metadata: metadata)
        #expect(preview.attachment.title == "Real Title")
        #expect(preview.attachment.description == "Real summary")
        #expect(preview.attachment.thumbnailData == nil)
        #expect(preview.embed.thumbnailURL == nil)
    }

    @Test("Link preview without a title falls back to the host")
    func linkPreviewFallsBackToHost() async throws {
        let metadata = try JSONDecoder().decode(ComposerLinkPreviewMetadata.self, from: Data(#"{"url":"https://blog.example/post","description":"Only text"}"#.utf8))
        let preview = await ComposerLinkPreviewResolver.resolve(try #require(URL(string: "https://blog.example/post")), metadata: metadata)
        #expect(preview.attachment.title == "blog.example")
        #expect(preview.attachment.description == "Only text")
    }

    @Test("Link preview uses the getLinkPreview XRPC method")
    func linkPreviewMethodPath() {
        #expect(SocialWireXRPCMethod.getLinkPreview == "/xrpc/app.thesocialwire.publication.getLinkPreview")
    }

    @Test("AppViewEnrollResponse decodes indexed count")
    func appViewEnrollResponseDecodesIndexedCount() throws {
        let data = Data("""
        {"indexed": 42}
        """.utf8)
        let decoded = try JSONDecoder().decode(AppViewEnrollResponse.self, from: data)
        #expect(decoded.indexed == 42)
    }

    @Test("PublicationSidebarResponseDTO decodes appViewScope and unread counts")
    func publicationSidebarDecodesScopeAndUnread() throws {
        let data = Data("""
        {
          "viewerDid": "did:plc:viewer",
          "allPublicationRows": [{
            "publicationId": "at://did:plc:author/site.standard.publication/p1",
            "authorDid": "did:plc:author",
            "title": "Pub",
            "discoveredAt": "2026-01-01T00:00:00.000Z",
            "unreadCount": 3,
            "appViewScope": {
              "authorDid": "did:plc:author",
              "publicationAtUri": "at://did:plc:author/site.standard.publication/p1",
              "publicationScopeAtUris": ["at://did:plc:author/com.standard.publication/p1"],
              "publicationSiteUrls": ["https://example.com"]
            }
          }],
          "folderSections": [{
            "folderRkey": "abc",
            "folderUri": "at://did:plc:viewer/app.thesocialwire.folder/abc",
            "publications": []
          }],
          "myPublications": [],
          "subscribedUnfoldered": [],
          "followingTabPublications": [],
          "enrollAuthorDids": ["did:plc:author"],
          "refreshedAt": "2026-01-01T00:00:00.000Z",
          "unreadCountsByPublicationId": {
            "at://did:plc:author/site.standard.publication/p1": 3
          }
        }
        """.utf8)
        let decoded = try JSONDecoder().decode(PublicationSidebarResponseDTO.self, from: data)
        #expect(decoded.allPublicationRows.count == 1)
        #expect(decoded.allPublicationRows[0].unreadCount == 3)
        #expect(decoded.folderSections?.count == 1)
        let counts = PublicationProjectionMapping.unreadCountsMap(from: decoded)
        #expect(counts["at://did:plc:author/site.standard.publication/p1"] == 3)
    }

    @Test("unreadCountsMap prefers unreadCountsByPublicationId over embedded row count")
    func unreadCountsMapPrefersRecordMap() throws {
        let data = Data("""
        {
          "viewerDid": "did:plc:viewer",
          "allPublicationRows": [{
            "publicationId": "did:plc:alice",
            "authorDid": "did:plc:alice",
            "title": "Alice",
            "discoveredAt": "2026-01-01T00:00:00.000Z",
            "unreadCount": 4,
            "appViewScope": {
              "authorDid": "did:plc:alice",
              "publicationAtUri": null,
              "publicationScopeAtUris": [],
              "publicationSiteUrls": []
            }
          }],
          "myPublications": [],
          "subscribedUnfoldered": [],
          "followingTabPublications": [],
          "enrollAuthorDids": [],
          "refreshedAt": "2026-01-01T00:00:00.000Z",
          "unreadCountsByPublicationId": { "did:plc:alice": 1 }
        }
        """.utf8)
        let decoded = try JSONDecoder().decode(PublicationSidebarResponseDTO.self, from: data)
        let counts = PublicationProjectionMapping.unreadCountsMap(from: decoded)
        #expect(counts["did:plc:alice"] == 1)
    }

    @Test("unreadCountsMap does not resurrect stale embedded counts when record map is empty")
    func unreadCountsMapIgnoresStaleEmbeddedWhenRecordEmpty() throws {
        let data = Data("""
        {
          "viewerDid": "did:plc:viewer",
          "allPublicationRows": [{
            "publicationId": "did:plc:alice",
            "authorDid": "did:plc:alice",
            "title": "Alice",
            "discoveredAt": "2026-01-01T00:00:00.000Z",
            "unreadCount": 2,
            "appViewScope": {
              "authorDid": "did:plc:alice",
              "publicationAtUri": null,
              "publicationScopeAtUris": [],
              "publicationSiteUrls": []
            }
          }],
          "myPublications": [],
          "subscribedUnfoldered": [],
          "followingTabPublications": [],
          "enrollAuthorDids": [],
          "refreshedAt": "2026-01-01T00:00:00.000Z",
          "unreadCountsByPublicationId": {}
        }
        """.utf8)
        let decoded = try JSONDecoder().decode(PublicationSidebarResponseDTO.self, from: data)
        let counts = PublicationProjectionMapping.unreadCountsMap(from: decoded)
        #expect(counts["did:plc:alice"] == nil)
    }

    @Test("AppViewEntryListResponse decodes entries")
    func appViewEntryListResponseDecodesEntries() throws {
        let data = Data("""
        {"entries":[{"entryId":"at://did/site.standard.document/a","title":"A","publishedAt":"2026-01-01T00:00:00.000Z","originalUrl":"https://example.com/a","isRead":true}],"cursor":null}
        """.utf8)
        let decoded = try JSONDecoder().decode(AppViewEntryListResponse.self, from: data)
        #expect(decoded.entries.count == 1)
        #expect(decoded.entries[0].title == "A")
        #expect(decoded.entries[0].originalUrl == "https://example.com/a")
        #expect(decoded.entries[0].isRead)
    }

    @Test("AppViewEntryDetailDTO decodes flat AppView entry payload")
    func appViewEntryDetailDTODecodesFlatPayload() throws {
        let data = Data("""
        {"entryId":"at://did/site.standard.document/a","title":"A","publishedAt":"2026-01-01T00:00:00.000Z","contentHtml":"<p>Hi</p>","originalUrl":"https://example.com/a","isRead":false}
        """.utf8)
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let dto = try decoder.decode(AppViewEntryDetailDTO.self, from: data)
        let entry = dto.toEntryDetail()
        #expect(entry.title == "A")
        #expect(entry.contentHtml == "<p>Hi</p>")
        #expect(entry.embedUrl == "https://example.com/a")
    }

    @Test("AppViewUnreadCountsResponse decodes count metadata")
    func appViewUnreadCountsResponseDecodesCounts() throws {
        let data = Data("""
        {"counts":{"at://did/site.standard.publication/p1":2},"generation":42,"accuracy":"exact","countedAt":"2026-01-01T00:00:00.000Z"}
        """.utf8)
        let decoded = try JSONDecoder().decode(AppViewUnreadCountsResponse.self, from: data)
        #expect(decoded.counts?["at://did/site.standard.publication/p1"] == 2)
        #expect(decoded.generation == 42)
        #expect(decoded.accuracy == "exact")
        #expect(decoded.countedAt == "2026-01-01T00:00:00.000Z")
    }

    @Test("GatewayMarkAllReadResponseDTO decodes confirmed boundaries")
    func gatewayMarkAllReadResponseDecodesMarked() throws {
        let data = Data("""
        {
          "marked": 7,
          "confirmedAt": "2026-07-28T20:00:00.000Z",
          "boundaries": [{
            "publicationId": "at://did/site.standard.publication/main",
            "createdAt": "2026-07-28T19:59:00.000Z",
            "entryId": "at://did/site.standard.document/latest"
          }],
          "unreadCounts": {"at://did/site.standard.publication/main": 0}
        }
        """.utf8)
        let decoded = try JSONDecoder().decode(GatewayMarkAllReadResponseDTO.self, from: data)
        #expect(decoded.marked == 7)
        #expect(decoded.boundaries.first?.entryId == "at://did/site.standard.document/latest")
        #expect(decoded.unreadCounts["at://did/site.standard.publication/main"] == 0)
    }
}
