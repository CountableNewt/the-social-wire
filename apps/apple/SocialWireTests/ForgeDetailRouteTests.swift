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
}
