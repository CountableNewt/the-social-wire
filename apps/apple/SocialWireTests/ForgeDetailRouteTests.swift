import Foundation
import Testing
@testable import SocialWire

@Suite("Forge embed routes")
struct ForgeDetailRouteTests {
    @Test("Recognizes supported detail routes", arguments: [
        "https://tangled.org/alice.test/repo/issues/42",
        "https://tangled.org/alice.test/repo/pulls/42",
        "https://tangled.org/alice.test/repo/commit/abcdef1",
        "https://tangled.org/alice.test/repo/pipelines",
        "https://tangled.org/alice.test",
        "https://knotless.dev/alice.test/repo/issue/bob.test/key",
        "https://knotless.dev/alice.test/repo/pull/bob.test/key",
        "https://knotless.dev/alice.test/repo/commit/abcdef1",
        "https://knotless.dev/alice.test"
    ])
    func supported(_ input: String) throws {
        let url = try #require(URL(string: input))
        #expect(ForgeDetailCache.reference(url) != nil)
    }

    @Test("Leaves invalid and unrelated URLs as ordinary links", arguments: [
        "https://example.com/alice.test/repo/issues/42",
        "http://tangled.org/alice.test/repo/issues/42",
        "https://tangled.org/alice.test/repo/issues/not-a-number",
        "https://knotless.dev/alice.test/repo/commit/nope",
        "https://knotless.dev/alice.test/repo"
    ])
    func unsupported(_ input: String) throws {
        let url = try #require(URL(string: input))
        #expect(ForgeDetailCache.reference(url) == nil)
    }

    @Test("Recognizes both current and legacy Tangled strings", arguments: [
        "https://tangled.org/strings/alice.test/key",
        "https://www.tangled.org/@alice.test/strings/key"
    ])
    func strings(_ input: String) throws {
        let url = try #require(URL(string: input))
        let reference = try #require(TangledStringMetadataCache.reference(url))
        #expect(reference.actor == "alice.test")
        #expect(reference.rkey == "key")
    }
    @Test("Normalizes ticket labels and counts")
    func ticketMetadata() {
        #expect(ForgeDetailCache.ticketLabels([" bug ", "", "bug", "help wanted"]) == ["bug", "help wanted"])
        #expect(ForgeDetailCache.commentCount(0) == 0)
        #expect(ForgeDetailCache.commentCount(12) == 12)
        #expect(ForgeDetailCache.commentCount(-1) == nil)
        #expect(ForgeDetailCache.commentCount(true) == nil)
    }
    @Test("Orders pinned Tangled repositories before other repositories")
    func pinnedRepositories() {
        let records: [[String: Any]] = [
            ["uri": "at://did:plc:first/org.tangled.repo/x", "value": ["declaration": ["name": "first"]]],
            ["uri": "at://did:plc:second/org.tangled.repo/x", "value": ["declaration": ["name": "second"]]]
        ]
        let repositories = ForgeDetailCache.tangledRepositories(records, pinned: ["did:plc:second"], owner: "alice.test")
        #expect(repositories.map(\.name) == ["second", "first"])
        #expect(repositories.first?.url.absoluteString == "https://tangled.org/alice.test/second")
    }

    @Test("Only accepts safe repository names and avatar URLs")
    func repositoryLinks() {
        #expect(ForgeDetailCache.repositoryURL(provider: "Knotless", owner: "alice.test", name: "../bad") == nil)
        #expect(ForgeDetailCache.httpsURL("http://example.com/a") == nil)
        #expect(ForgeDetailCache.httpsURL("https://user@example.com/a") == nil)
    }

    @Test("Parses YouTube links into a fixed player origin")
    func youtubePlayer() throws {
        let source = try #require(URL(string: "https://youtu.be/abcdefghijk?t=1m30s"))
        #expect(ExternalMediaURL.youtubePlayer(source)?.absoluteString == "https://www.youtube-nocookie.com/embed/abcdefghijk?start=90")
        let watch = try #require(URL(string: "https://www.youtube.com/watch?v=abcdefghijk"))
        #expect(ExternalMediaURL.youtubePlayer(watch)?.host == "www.youtube-nocookie.com")
        let impostor = try #require(URL(string: "https://youtube.com.example/watch?v=abcdefghijk"))
        #expect(ExternalMediaURL.youtubePlayer(impostor) == nil)
        let invalid = try #require(URL(string: "https://youtu.be/short"))
        #expect(ExternalMediaURL.youtubePlayer(invalid) == nil)
    }

    @Test("Parses only hosted Streamplace channels")
    func streamplacePlayer() throws {
        let source = try #require(URL(string: "https://stream.place/alice.test"))
        let player = try #require(ExternalMediaURL.streamplacePlaylist(source))
        #expect(player.host == "stream.place")
        #expect(URLComponents(url: player, resolvingAgainstBaseURL: false)?.queryItems?.first?.value == "alice.test")
        let invalid = try #require(URL(string: "https://stream.place/alice.test/extra"))
        #expect(ExternalMediaURL.streamplacePlaylist(invalid) == nil)
    }
    @Test("Stream directory excludes ended streams and keeps live metadata")
    func liveDirectory() throws {
        let data = Data(#"{"streams":[{"author":{"did":"did:plc:abc","handle":"alice.test"},"record":{"title":"Live Coding","endedAt":null,"activity":{"name":"Coding"}},"viewerCount":{"count":12}},{"author":{"did":"did:plc:ended"},"record":{"endedAt":"2026-01-01T00:00:00Z"}}]}"#.utf8)
        let streams = try #require(StreamplaceDirectoryCache.parse(data))
        #expect(streams.count == 1)
        #expect(streams[0].title == "Live Coding")
        #expect(streams[0].viewers == 12)
        #expect(streams[0].activity == "Coding")
        #expect(streams[0].poster?.host == "stream.place")
    }
    @Test("TestFlight hides Streamplace and Podcasts")
    func testFlightFeatureAvailability() {
        #if SOCIALWIRE_TESTFLIGHT
        #expect(!SocialWireAPIEnvironment.streamplaceEnabled)
        #expect(!SocialWireAPIEnvironment.podcastsEnabled)
        #else
        #expect(SocialWireAPIEnvironment.streamplaceEnabled)
        #endif
    }
}
