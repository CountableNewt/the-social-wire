import Foundation
import Testing
@testable import SocialWire

@Suite("Podcasts")
struct PodcastTests {
    @Test("Record keys match the web client's base32 SHA-256 encoding")
    func recordKeys() {
        let key = PodcastRecordKey.make("episode:abc")
        #expect(key.count == 52)
        #expect(key.allSatisfy { "abcdefghijklmnopqrstuvwxyz234567".contains($0) })
        #expect(PodcastRecordKey.make("episode:abc") == key)
        #expect(PodcastRecordKey.make("").hasPrefix("4oymiquy"))
    }

    @Test("Subscriptions key public shows by catalog ID and private feeds by URL")
    func subscriptionKeys() {
        let publicShow = PodcastSubscription(kind: "public", showId: "podcast:1", feedUrl: "https://a.example/feed", title: "A", artworkUrl: nil, createdAt: "2026-12-01T00:00:00Z")
        let privateShow = PodcastSubscription(kind: "private", showId: nil, feedUrl: "https://a.example/feed?token=x", title: "B", artworkUrl: nil, createdAt: "2026-12-01T00:00:00Z")
        #expect(publicShow.keySource == "show|podcast:1")
        #expect(privateShow.keySource == "private|https://a.example/feed?token=x")
        #expect(privateShow.record.object?["showId"] == nil)
    }

    @Test("Settings clamp rate, skip intervals and queue length")
    func settings() {
        var settings = PodcastSettings(playbackRate: 900, skipSilence: true, skipForwardSeconds: 1, skipBackSeconds: 20,
            queue: (0..<250).map { PodcastQueueItem(episodeId: "e\($0)", showId: "s") })
        settings = settings.normalized()
        #expect(settings.playbackRate == 300)
        #expect(settings.forwardInterval == 30)
        #expect(settings.backInterval == 20)
        #expect(settings.queue.count == PodcastSettings.maximumQueue)
    }

    @Test("Progress decodes from a Space record")
    func progress() throws {
        let row = PodcastProgress(episodeId: "e", showId: "s", positionMs: 61_500, durationMs: 3_600_000, completed: false, updatedAt: "2026-12-01T00:00:00Z")
        let decoded = try JSONDecoder().decode(PodcastProgress.self, from: JSONEncoder().encode(row.record))
        #expect(decoded == row)
        #expect(decoded.positionSeconds == 61.5)
    }

    @Test("Player times round-trip")
    func times() {
        #expect(PodcastTime.format(3723) == "1:02:03")
        #expect(PodcastTime.format(65) == "1:05")
        #expect(PodcastTime.parse("1:02:03") == 3723)
        #expect(PodcastTime.parse("12:30") == 750)
        #expect(PodcastTime.parse("90") == 90)
        #expect(PodcastTime.parse("1:75") == nil)
    }

    @Test("Clips are one second to ten minutes inside the episode")
    func clipRanges() {
        #expect(PodcastClipRenderer.validate(start: 10, end: 40, duration: 100) == nil)
        #expect(PodcastClipRenderer.validate(start: 10, end: 10.5, duration: nil) != nil)
        #expect(PodcastClipRenderer.validate(start: 0, end: 601, duration: nil) != nil)
        #expect(PodcastClipRenderer.validate(start: 90, end: 120, duration: 100) != nil)
    }

    @Test("Silence intervals only redirect playback inside the pause")
    func silence() {
        let interval = PodcastSilenceInterval(start: 1.1, end: 1.9)
        #expect(interval.destination(at: 1.5) == 1.9)
        #expect(interval.destination(at: 2.0) == nil)
        #expect(interval.destination(at: 1.0) == nil)
    }

    @Test("TestFlight sign-in omits only podcast permissions")
    @MainActor
    func pausedPodcastPermissions() {
        let requested = ATProtoOAuthService.removingPodcastPermissions(from: ATProtoOAuthService.featureScopeCatalog)
        let actual = Set(requested.split(separator: " ").map(String.init))
        let full = Set(ATProtoOAuthService.featureScopeCatalog.split(separator: " ").map(String.init))
        let removed: Set<String> = [PersonalSpaceClient.podcastScope,
                                    "repo:app.thesocialwire.podcast.clip?action=create&action=update&action=delete",
                                    "blob:audio/*"]
        #expect(full.subtracting(actual) == removed)
        #expect(actual == full.subtracting(removed))
        #expect(!OAuthScopePermissions.grants(requested, contain: [PersonalSpaceClient.podcastScope], actorDID: "did:plc:viewer"))
        #expect(ATProtoOAuthService.parRequestFields(codeChallenge: "challenge", state: "state", loginHint: "did:plc:viewer", requestedScopes: requested)["scope"] == requested)
    }

    @Test("Podcast Space access is required only for podcast features")
    @MainActor
    func scopes() {
        let did = "did:plc:viewer"
        let requestsPodcastAccess = SocialWireAPIEnvironment.podcastsEnabled
        #expect(OAuthScopePermissions.grants(ATProtoOAuthService.scopes, contain: [PersonalSpaceClient.podcastScope], actorDID: did) == requestsPodcastAccess)
        #expect(OAuthScopePermissions.grants(ATProtoOAuthService.featureScopeCatalog, contain: [PersonalSpaceClient.podcastScope], actorDID: did))
        let legacy = [PersonalSpaceClient.scope, PersonalSpaceClient.schedulingScope, PersonalSpaceClient.migrationScope].joined(separator: " ")
        #expect(OAuthScopePermissions.grants(legacy, contain: [PersonalSpaceClient.scope], actorDID: did))
        #expect(!OAuthScopePermissions.grants(legacy, contain: [PersonalSpaceClient.podcastScope], actorDID: did))
        #expect(ATProtoOAuthService.scopes.contains("repo:app.thesocialwire.podcast.clip?action=create&action=update&action=delete") == requestsPodcastAccess)
    }

#if DEBUG
    @Test("Missing podcast permissions offer reauthorization before any network request")
    @MainActor
    func missingPermissionsRecovery() async throws {
        let auth = ATProtoOAuthService(keychain: OAuthTestSessionStore())
        auth.configureNewsShellFixtureSession(includePodcastPermissions: false)
        let viewer = try #require(auth.session?.did)
        let xrpc = XRPCClient(auth: auth, resolver: ATProtoResolver())
        let gateway = SocialWireGatewayClient(auth: auth)
        let library = PodcastLibraryModel(viewer: viewer, gateway: gateway, xrpc: xrpc, auth: auth)
        #expect(library.requiresAuthorization)
        await library.load()
        #expect(library.hasLoaded)
        #expect(library.errorMessage != nil)
        #expect(library.requiresAuthorization)
        auth.configureNewsShellFixtureSession(includePodcastPermissions: true)
        #expect(!library.requiresAuthorization)
    }
#endif

}
