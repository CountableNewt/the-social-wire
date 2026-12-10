import Feeds
import Foundation
import Testing
@testable import SocialWire

@Suite("Post Management")
@MainActor
struct PostManagementTests {
    @Test("Editing is once, within five minutes, and requires a week-old account")
    func eligibility() {
        let now = Date()
        let account = now.addingTimeInterval(-604800)
        #expect(PostManagementClient.canEdit(createdAt: now.addingTimeInterval(-300), updatedAt: nil, accountCreatedAt: account, now: now))
        #expect(!PostManagementClient.canEdit(createdAt: now.addingTimeInterval(-301), updatedAt: nil, accountCreatedAt: account, now: now))
        #expect(!PostManagementClient.canEdit(createdAt: now.addingTimeInterval(1), updatedAt: nil, accountCreatedAt: account, now: now))
        #expect(!PostManagementClient.canEdit(createdAt: now, updatedAt: "edited", accountCreatedAt: account, now: now))
        #expect(!PostManagementClient.canEdit(createdAt: now, updatedAt: nil, accountCreatedAt: nil, now: now))
        #expect(!PostManagementClient.canEdit(createdAt: now, updatedAt: nil, accountCreatedAt: now.addingTimeInterval(-604799), now: now))
    }

    @Test("Edits preserve record fields and atomically replace the same key against the read commit")
    func atomicEdit() async throws {
        let fixture = PostManagementTransport()
        let client = PostManagementClient(did: "did:plc:owner", query: { try await fixture.query($0, $1) }, procedure: { try await fixture.procedure($0, $1) })
        let result = try await client.edit(post(), text: "Corrected https://example.com", accountCreatedAt: Date().addingTimeInterval(-700000))
        #expect(result.originalText == "Original")
        #expect(result.facets.count == 1)
        let body = try #require(await fixture.body)
        #expect(body["swapCommit"]?.string == "commit-head")
        let writes = try #require(body["writes"]?.array)
        #expect(writes.count == 2)
        #expect(writes[0].object?["$type"]?.string == "com.atproto.repo.applyWrites#delete")
        #expect(writes[1].object?["rkey"]?.string == "post-key")
        let record = try #require(writes[1].object?["value"]?.object)
        #expect(record["originalText"]?.string == "Original")
        #expect(record["embed"] == .object(["media": .string("unchanged")]))
        #expect(record["reply"] == .object(["parent": .string("unchanged")]))
        #expect(record["langs"] == .array([.string("en")]))
        #expect(record["custom"]?.string == "preserved")
    }

    @Test("Another account cannot delete a post and failed writes do not create tombstones")
    func ownership() async {
        let client = PostManagementClient(did: "did:plc:other", query: { _, _ in Issue.record("Unexpected read"); return Data() }, procedure: { _, _ in Issue.record("Unexpected write"); return Data() })
        await #expect(throws: PostManagementClient.Failure.self) { try await client.delete(post()) }
        let store = PostManagementStore()
        #expect(!store.deleted.contains(post().uri))
    }

    @Test("Deletion carries the expected record CID")
    func deleteConcurrency() async throws {
        let fixture = PostManagementTransport()
        let client = PostManagementClient(did: "did:plc:owner", query: { try await fixture.query($0, $1) }, procedure: { try await fixture.procedure($0, $1) })
        try await client.delete(post())
        let body = try #require(await fixture.body)
        #expect(body["swapRecord"]?.string == "post-cid")
        #expect(body["rkey"]?.string == "post-key")
    }

    @Test("Unicode corrections retain custom links using UTF-8 offsets")
    func customFacets() {
        let facet: JSONValue = .object(["index": .object(["byteStart": .number(5), "byteEnd": .number(9)]), "features": .array([.object(["$type": .string("app.bsky.richtext.facet#link"), "uri": .string("https://full.example")])])])
        let values = PostManagementClient.preservedFacets(.array([facet]), old: "😀 link", new: "😀 new link")
        let result = PostManagementClient.timelineFacets(.array(values))
        #expect(result.first?.byteStart == 9)
        #expect(result.first?.byteEnd == 13)
        #expect(result.first?.features == [.link(uri: "https://full.example")])
    }

    @Test("Incoming post envelopes hydrate edit history without extra fetches")
    func historyOverlay() throws {
        let store = PostManagementStore()
        let data = Data(#"{"feed":[{"post":{"uri":"at://owner/app.bsky.feed.post/key","record":{"text":"Changed","originalText":"Original","updatedAt":"now"}}}]}"#.utf8)
        store.ingest(data)
        #expect(store.edits["at://owner/app.bsky.feed.post/key"]?.originalText == "Original")
        store.markDeleted("at://owner/app.bsky.feed.post/key")
        store.ingest(data)
        #expect(store.deleted.contains("at://owner/app.bsky.feed.post/key"))
    }

    @Test("Markdown formatting toggles selected text and preserves its selection")
    func markdownSelection() {
        let bold = PostMarkdownFormatting.toggle("A word here", selection: 2..<6, marker: "**")
        #expect(bold.text == "A **word** here")
        #expect(bold.selection == 4..<8)
        let unbold = PostMarkdownFormatting.toggle(bold.text, selection: bold.selection, marker: "**")
        #expect(unbold.text == "A word here")
        #expect(unbold.selection == 2..<6)
        let italic = PostMarkdownFormatting.toggle(bold.text, selection: bold.selection, marker: "*")
        #expect(italic.text == "A ***word*** here")
    }

    @Test("Native post rendering displays emphasis while retaining link attributes")
    func markdownRendering() throws {
        let rendered = PostMarkdownFormatting.render(AttributedString("**Bold** and *italic* and ~~old~~"))
        #expect(String(rendered.characters) == "Bold and italic and old")
        #expect(rendered.runs.contains { $0.inlinePresentationIntent?.contains(.stronglyEmphasized) == true })
        #expect(rendered.runs.contains { $0.inlinePresentationIntent?.contains(.emphasized) == true })
        #expect(rendered.runs.contains { $0.inlinePresentationIntent?.contains(.strikethrough) == true })
        let code = PostMarkdownFormatting.render(AttributedString("`**literal**`"))
        #expect(String(code.characters) == "**literal**")
        #expect(code.runs.allSatisfy { $0.inlinePresentationIntent?.contains(.code) == true })
    }

    @Test("Native publication stores Markdown source instead of discarding link markup")
    func markdownPublication() async throws {
        let fixture = PostManagementTransport()
        let source = MarkdownPostActionSource(sessionDID: { "did:plc:owner" }, procedure: { try await fixture.procedure($0, $1) }, blobUpload: nil)
        try await source.createPost(text: "**Bold** [Link](https://example.com)", mentions: [:], images: [])
        let envelope = try #require(await fixture.body)
        let record = try #require(envelope["record"]?.object)
        #expect(record["text"]?.string == "**Bold** [Link](https://example.com)")
        #expect(record["facets"]?.array?.isEmpty == false)
    }

    @Test("A quoted thread resumes with the selected authors and keeps its first post as root")
    func mixedAuthorQuoteThread() async throws {
        let fixture = ThreadTransport()
        let model = PostComposerModel(context: .quote(post()))
        let brand = "did:plc:brand"
        let personal = "did:plc:owner"
        model.setPostingAccount(brand, for: model.activeDraftID)
        model.addDraft()
        #expect(model.drafts.last?.postingAccountDID == brand)
        model.setPostingAccount(nil, for: model.activeDraftID)
        model.updateText("Second", for: model.activeDraftID)
        model.addDraft()
        model.setPostingAccount(brand, for: model.activeDraftID)
        model.updateText("Third", for: model.activeDraftID)
        func source(_ did: String?) -> MarkdownPostActionSource {
            let author = did ?? personal
            return MarkdownPostActionSource(sessionDID: { author }, procedure: { _, body in
                try await fixture.write(body)
            }, blobUpload: nil)
        }
        await model.send(using: { did in
            guard did != nil else { throw DelegatedAccountError.accountChanged }
            return source(did)
        })
        #expect(await fixture.writes.isEmpty)
        await model.send(using: source)
        #expect(model.publishedCount == 1)
        #expect(!model.didPost)
        await model.send(using: source)
        #expect(model.didPost)
        let writes = await fixture.writes
        #expect(writes.compactMap { $0["repo"]?.string } == [brand, personal, brand])
        let records = writes.compactMap { $0["record"]?.object }
        try #require(records.count == 3)
        #expect(records[0]["embed"]?.object?["record"]?.object?["uri"]?.string == post().uri)
        #expect(records[1]["reply"]?.object?["parent"]?.object?["uri"]?.string == "at://\(brand)/app.bsky.feed.post/1")
        #expect(records[2]["reply"]?.object?["root"]?.object?["cid"]?.string == "cid1")
        #expect(records[2]["reply"]?.object?["parent"]?.object?["uri"]?.string == "at://\(personal)/app.bsky.feed.post/2")
    }

    @Test("Markdown link destinations and code do not create duplicate or unintended facets")
    func markdownFacetProtection() throws {
        let text = "[Link](https://new.example) `@code.test #ignored https://ignored.example` @person.test #tag"
        let facets = PostManagementClient.sourceFacets(text, mentions: ["person.test": "did:plc:person", "code.test": "did:plc:code"])
        let rendered = PostManagementClient.timelineFacets(.array(facets))
        #expect(rendered.count == 3)
        #expect(rendered[0].features == [.link(uri: "https://new.example")])
        #expect(rendered.contains { $0.features == [.mention(did: "did:plc:person")] })
        #expect(!rendered.contains { $0.features == [.mention(did: "did:plc:code")] })
        #expect(PostManagementClient.sourceFacets("```\n@code.test #tag https://ignored.example\n```", mentions: ["code.test": "did:plc:code"]).isEmpty)
        let old = PostManagementClient.sourceFacets("[Link](https://old.example)", mentions: [:])
        let replaced = PostManagementClient.sourceFacets("[Link](https://new.example)", mentions: [:], preserving: old)
        #expect(PostManagementClient.timelineFacets(.array(replaced)).first?.features == [.link(uri: "https://new.example")])
        #expect(replaced.count == 1)
    }

    @Test("Escaped Markdown punctuation is literal and backslash parity preserves formatting")
    func escapedMarkdown() {
        let literal = PostMarkdownFormatting.render(AttributedString(#"\*literal\* and *italic*"#))
        #expect(String(literal.characters) == "*literal* and italic")
        let literalRange = literal.range(of: "*literal*")!
        #expect(literal[literalRange].runs.allSatisfy { $0.inlinePresentationIntent?.contains(.emphasized) != true })
        let even = PostMarkdownFormatting.render(AttributedString(#"\\*italic*"#))
        #expect(String(even.characters) == #"\italic"#)
        #expect(even.runs.contains { $0.inlinePresentationIntent?.contains(.emphasized) == true })
        let odd = PostMarkdownFormatting.render(AttributedString(#"\\\*literal\*"#))
        #expect(String(odd.characters) == #"\*literal*"#)
        #expect(odd.runs.allSatisfy { $0.inlinePresentationIntent?.contains(.emphasized) != true })
        let code = PostMarkdownFormatting.render(AttributedString(#"`\*literal\*`"#))
        #expect(String(code.characters) == #"\*literal\*"#)
        #expect(code.runs.allSatisfy { $0.inlinePresentationIntent?.contains(.code) == true })
        let escapedCode = PostMarkdownFormatting.render(AttributedString(#"\`literal\`"#))
        #expect(String(escapedCode.characters) == "`literal`")
        #expect(escapedCode.runs.allSatisfy { $0.inlinePresentationIntent?.contains(.code) != true })
    }

    @Test("Visible posts share one account creation-date lookup")
    func accountAgeCoalescing() async {
        let store = PostManagementStore()
        let counter = ProfileRequestCounter()
        let request: AppServices.AppViewRequest = { _, _ in await counter.request() }
        async let first = store.accountCreatedAt(did: "did:plc:owner", request: request)
        async let second = store.accountCreatedAt(did: "did:plc:owner", request: request)
        let dates = await (first, second)
        #expect(dates.0 == dates.1)
        #expect(dates.0 != nil)
        #expect(await counter.count == 1)
    }

    @Test("Old-CID engagement results cannot restore state after an edit", arguments: ["like", "repost"], [0, 1, 2, 3])
    func staleEngagement(kind: String, scenario: Int) async {
        let existing = scenario >= 2
        let fails = scenario % 2 == 1
        let initial = TimelinePost(uri: post().uri, cid: post().cid, author: post().author, text: "Original", createdAt: Date(),
                                   repostCount: existing ? 4 : 0, likeCount: existing ? 3 : 0,
                                   viewerLikeURI: existing ? "at://did:plc:owner/app.bsky.feed.like/old" : nil,
                                   viewerRepostURI: existing ? "at://did:plc:owner/app.bsky.feed.repost/old" : nil)
        let model = PostActionsModel(post: initial)
        let source = DeferredPostActionSource()
        let operation = Task { @MainActor in
            if kind == "like" { await model.toggleLike(using: source) }
            else { await model.toggleRepost(using: source) }
        }
        await source.waitUntilStarted()
        model.didEditPost(PostManagementStore.Edit(cid: "edited-cid", text: "Corrected", originalText: "Original", updatedAt: "now", facets: []))
        await source.finish(fails: fails)
        await operation.value
        #expect(model.post.cid == "edited-cid")
        #expect(model.likeURI == nil)
        #expect(model.repostURI == nil)
        #expect(model.likeCount == 0)
        #expect(model.repostCount == 0)
        #expect(model.feedbackGeneration == 0)
        #expect(model.errorGeneration == 0)
        #expect(!model.isUpdatingLike)
        #expect(!model.isUpdatingRepost)
    }

    private func post() -> TimelinePost {
        TimelinePost(uri: "at://did:plc:owner/app.bsky.feed.post/post-key", cid: "post-cid",
                     author: TimelineAuthor(did: "did:plc:owner", handle: "owner.test", displayName: "Owner"),
                     text: "Original", createdAt: Date())
    }
}

private actor PostManagementTransport {
    var body: [String: JSONValue]?
    func query(_ method: String, _ arguments: [String: String]) throws -> Data {
        if method == "com.atproto.sync.getLatestCommit" { return Data(#"{"cid":"commit-head"}"#.utf8) }
        let value: [String: JSONValue] = ["$type": .string("app.bsky.feed.post"), "text": .string("Original"),
            "createdAt": .string(ISO8601DateFormatter().string(from: Date())),
            "embed": .object(["media": .string("unchanged")]), "reply": .object(["parent": .string("unchanged")]),
            "langs": .array([.string("en")]), "custom": .string("preserved")]
        return try JSONEncoder().encode(["cid": JSONValue.string("post-cid"), "value": .object(value)])
    }
    func procedure(_ method: String, _ data: Data) throws -> Data {
        body = try JSONDecoder().decode([String: JSONValue].self, from: data)
        return Data(#"{"uri":"at://did:plc:owner/app.bsky.feed.post/new-key","cid":"new-cid"}"#.utf8)
    }
}

private actor ThreadTransport {
    var writes: [[String: JSONValue]] = []
    private var failedOnce = false

    func write(_ data: Data) throws -> Data {
        if writes.count == 1 && !failedOnce {
            failedOnce = true
            throw URLError(.notConnectedToInternet)
        }
        let envelope = try JSONDecoder().decode([String: JSONValue].self, from: data)
        let did = try #require(envelope["repo"]?.string)
        writes.append(envelope)
        return try JSONEncoder().encode(SocialPostReference(
            uri: "at://\(did)/app.bsky.feed.post/\(writes.count)", cid: "cid\(writes.count)"
        ))
    }
}

private actor ProfileRequestCounter {
    var count = 0
    func request() -> Data {
        count += 1
        return Data(#"{"did":"did:plc:owner","createdAt":"2026-01-01T00:00:00Z"}"#.utf8)
    }
}

private actor DeferredPostActionSource: PostActionSource {
    private var continuation: CheckedContinuation<String, any Error>?
    private var startedWaiters: [CheckedContinuation<Void, Never>] = []

    func waitUntilStarted() async {
        guard continuation == nil else { return }
        await withCheckedContinuation { startedWaiters.append($0) }
    }
    func finish(fails: Bool) {
        let pending = continuation
        continuation = nil
        if fails { pending?.resume(throwing: URLError(.notConnectedToInternet)) }
        else { pending?.resume(returning: "at://did:plc:owner/app.bsky.feed.like/stale-result") }
    }
    private func suspend() async throws -> String {
        try await withCheckedThrowingContinuation { continuation in
            self.continuation = continuation
            startedWaiters.forEach { $0.resume() }
            startedWaiters = []
        }
    }
    func like(_ post: TimelinePost) async throws -> String { try await suspend() }
    func unlike(recordURI: String) async throws { _ = try await suspend() }
    func repost(_ post: TimelinePost) async throws -> String { try await suspend() }
    func undoRepost(recordURI: String) async throws { _ = try await suspend() }
    func reply(text: String, mentions: [String: String], to post: TimelinePost) async throws { throw URLError(.unsupportedURL) }
    func quote(text: String, mentions: [String: String], post: TimelinePost) async throws { throw URLError(.unsupportedURL) }
}
