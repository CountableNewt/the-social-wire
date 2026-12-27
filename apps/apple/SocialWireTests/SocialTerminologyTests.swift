import Foundation
import Testing
@testable import SocialWire

struct SocialTerminologyTests {
    @Test func privatePreferencesRequireTheMatchingSpaceAndOwner() throws {
        let viewer = "did:plc:a"
        let space = "at:space/\(viewer)/app.thesocialwire.personal/self"
        var envelope = SyncPreferencesEnvelope(etag: nil, revision: nil, cid: nil, cachedAt: nil, record: nil)
        #expect(!envelope.isPrivatePreferences(for: viewer))
        envelope.space = space
        envelope.uri = "\(space)/did:plc:b/app.thesocialwire.preferences/self"
        #expect(!envelope.isPrivatePreferences(for: viewer))
        envelope.uri = "\(space)/\(viewer)/app.thesocialwire.preferences/self"
        #expect(envelope.isPrivatePreferences(for: viewer))
        #expect(!envelope.isPrivatePreferences(for: "did:plc:b"))
    }

    @MainActor @Test func savedFeedPostsDefaultOnAndRespectPendingLocalChanges() throws {
        let suite = UUID().uuidString
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        func store(_ viewer: String) -> SocialTerminologyStore {
            SocialTerminologyStore(viewer: viewer, defaults: defaults) { throw URLError(.notConnectedToInternet) }
        }
        let first = store("did:plc:a")
        #expect(first.savedFeedPosts)
        first.receive(nil, savedFeedPosts: false, at: first.revision)
        #expect(!first.savedFeedPosts)
        #expect(!store("did:plc:a").savedFeedPosts)
        #expect(store("did:plc:b").savedFeedPosts)
        first.savedFeedPosts = true
        let restored = store("did:plc:a")
        restored.receive(nil, savedFeedPosts: false, at: restored.revision)
        #expect(restored.savedFeedPosts)
    }

    @Test func termsAreLocalToViewer() throws {
        let suite = UUID().uuidString
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let terms = SocialTerminology(post: .poast, follower: .oomf, mutual: .moot)
        terms.save(for: "did:plc:a", defaults: defaults)
        #expect(SocialTerminology.load(for: "did:plc:a", defaults: defaults) == terms)
        #expect(SocialTerminology.load(for: "did:plc:b", defaults: defaults) == SocialTerminology())
        #expect(terms.posts == "Poasts")
        #expect(terms.followers == "oomfs")
        #expect(terms.mutuals == "moots")
        #expect(SocialTerminology(post: .skeet).posts == "Skeets")
    }
}
