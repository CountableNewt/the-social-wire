import Foundation
import Testing
@testable import SocialWire

@Suite("Tangled repository links")
struct TangledRepositoryCacheTests {
    @Test("Recognizes repository links with and without an at sign", arguments: [
        "https://tangled.org/sam.example/project",
        "https://tangled.sh/@sam.example/project",
        "https://www.tangled.org/sam.example/project/tree/main/src",
        "https://knotless.dev/sam.example/project",
        "https://www.knotless.dev/sam.example/project/blob/main/file.swift"
    ])
    func repositoryReference(url: String) throws {
        let parsedURL = try #require(URL(string: url))
        let reference = try #require(TangledRepositoryCache.reference(parsedURL))
        #expect(reference.owner == "sam.example")
        #expect(reference.name == "project")
    }

    @Test("Normalizes language sizes and ignores invalid entries")
    func languageSizes() {
        let shares = TangledRepositoryCache.languageShares([
            ["name": "Swift", "bytes": 300],
            ["name": "Shell", "bytes": 100],
            ["name": "Invalid", "bytes": -1],
            ["name": " ", "bytes": 200]
        ])
        #expect(shares.map(\.name) == ["Swift", "Shell"])
        #expect(shares.map(\.fraction) == [0.75, 0.25])
    }

    @Test("Uses permille when byte counts are unavailable")
    func languagePermille() {
        let shares = TangledRepositoryCache.languageShares([
            ["name": "Swift", "permille": 800],
            ["name": "Shell", "permille": 200]
        ])
        #expect(shares.map(\.fraction) == [0.8, 0.2])
    }

    @Test("Normalizes Tangled language sizes using the reported total")
    func tangledLanguages() {
        let shares = TangledRepositoryCache.languageShares([
            ["name": "Swift", "size": 300], ["name": "Shell", "size": 100]
        ], totalSize: 500)
        #expect(shares.map(\.fraction) == [0.6, 0.2])
    }

    @Test("Rejects unsafe knot origins", arguments: [
        "http://knot.example", "https://user:pass@knot.example", "https://127.0.0.1",
        "https://printer.local", "https://knot.example:8080", "https://localhost"
    ])
    func unsafeKnot(origin: String) {
        #expect(TangledRepositoryCache.knotOrigin(origin) == nil)
    }

    @Test("Accepts a public HTTPS knot origin")
    func publicKnot() {
        #expect(TangledRepositoryCache.knotOrigin("knot.example")?.absoluteString == "https://knot.example")
    }

    @Test("Leaves other forge routes and unsafe URLs as ordinary links", arguments: [
        "https://tangled.org/sam.example/project/issues/1",
        "https://tangled.org/strings/sam.example/key",
        "https://other.example/sam.example/project",
        "http://tangled.org/sam.example/project",
        "https://tangled.org/sam.example/strings"
    ])
    func otherReference(url: String) throws {
        let parsedURL = try #require(URL(string: url))
        #expect(TangledRepositoryCache.reference(parsedURL) == nil)
    }
    @Test("Returns repository details before optional enrichment finishes")
    func progressiveRepository() async throws {
        let url = try #require(URL(string: "https://tangled.org/sam.example/project"))
        let gate = RepositoryEnrichmentGate()
        let cache = TangledRepositoryCache(baseLoader: { _ in
            TangledRepositoryMetadata(provider: "Tangled", repositoryDID: "did:plc:repo", owner: "sam.example", name: "project", description: "Description", topics: [])
        }, detailLoader: { base, _ in
            await gate.wait()
            var enriched = base
            enriched.stars = 42
            return enriched
        })
        let basic = await cache.basicMetadata(for: url)
        #expect(basic?.description == "Description")
        #expect(basic?.stars == nil)
        let loading = Task { await cache.metadata(for: url) }
        await gate.waitUntilStarted()
        #expect(await cache.basicMetadata(for: url)?.name == "project")
        await gate.finish()
        #expect(await loading.value?.stars == 42)
        #expect(await cache.basicMetadata(for: url)?.stars == 42)
    }

    @Test("Returns repository details before a slow knot reports languages")
    func progressiveLanguages() async throws {
        let url = try #require(URL(string: "https://tangled.org/sam.example/project"))
        let gate = RepositoryEnrichmentGate()
        let cache = TangledRepositoryCache(baseLoader: { _ in
            TangledRepositoryMetadata(provider: "Tangled", repositoryDID: "did:plc:repo", owner: "sam.example", name: "project", description: nil, topics: [])
        }, detailLoader: { base, _ in
            var enriched = base
            enriched.stars = 42
            return enriched
        }, languageLoader: { _ in
            await gate.wait()
            return [.init(name: "Swift", fraction: 1)]
        })
        let loading = Task { await cache.metadataWithLanguages(for: url) }
        await gate.waitUntilStarted()
        let details = await cache.metadata(for: url)
        #expect(details?.stars == 42)
        #expect(details?.languages.isEmpty == true)
        await gate.finish()
        let complete = await loading.value
        #expect(complete?.stars == 42)
        #expect(complete?.languages.map(\.name) == ["Swift"])
        #expect(await cache.basicMetadata(for: url)?.languages.map(\.name) == ["Swift"])
    }

    private actor RepositoryEnrichmentGate {
        private var continuation: CheckedContinuation<Void, Never>?
        private var started = false
        func wait() async {
            started = true
            await withCheckedContinuation { continuation = $0 }
        }
        func waitUntilStarted() async {
            while !started { await Task.yield() }
        }
        func finish() { continuation?.resume(); continuation = nil }
    }
}
