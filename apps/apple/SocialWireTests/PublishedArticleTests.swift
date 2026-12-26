import Foundation
import Testing
@testable import SocialWire

@Suite("Published articles")
@MainActor
struct PublishedArticleTests {
    private let viewer = "did:plc:viewer"

    private func article(host: String = "markpub.at", blob: Bool = false) -> PublishedArticle {
        let site = "at://\(viewer)/site.standard.publication/site"
        var text: [String: JSONValue] = ["markdown": .string("Original"), "future": .bool(true)]
        if blob { text["textBlob"] = .object(["ref": .string("blob")]) }
        let record: JSONValue = .object([
            "$type": .string(PublishedArticle.document), "site": .string(site),
            "title": .string("Title"), "path": .string("/original"),
            "publishedAt": .string("2026-01-01T00:00:00Z"),
            "coverImage": .object(["future": .bool(true)]), "unknown": .number(5),
            "content": .object(["$type": .string("at.markpub.markdown"), "text": .object(text)])
        ])
        return PublishedArticle(
            documentRecord: RepoRecord(uri: "at://\(viewer)/site.standard.document/3mabcdef23456", cid: "old", value: record),
            publicationRecord: RepoRecord(uri: site, cid: "site", value: .object([
                "$type": .string(PublishedArticle.publication), "url": .string("https://\(host)")
            ]))
        )
    }

    @Test func editPreservesUnknownFields() throws {
        let article = article()
        var edit = PublishedArticleEdit(article)
        edit.markdown = "Changed"
        edit.tags = "news, travel, news"
        edit.path = "changed"
        let value = try #require(edit.record(for: article, now: .now).object)
        for key in ["publishedAt", "site", "coverImage", "unknown"] {
            #expect(value[key] == article.fields[key])
        }
        #expect(value["path"] == .string("/changed"))
        #expect(value["tags"] == .array([.string("news"), .string("travel")]))
        let text = value["content"]?.object?["text"]?.object
        #expect(text?["future"] == .bool(true))
        #expect(text?["markdown"] == .string("Changed"))
        #expect(value["textContent"] == .string("Changed"))
    }

    @Test func restrictedBodiesAndUnsafePaths() throws {
        for article in [article(host: "leaflet.pub"), article(blob: true)] {
            var edit = PublishedArticleEdit(article)
            #expect(edit.markdown == nil)
            edit.title = "Changed"
            let value = try edit.record(for: article, now: .now)
            #expect(value.object?["content"] == article.fields["content"])
            edit.markdown = "Override"
            #expect(throws: (any Error).self) { try edit.record(for: article, now: .now) }
        }
        let article = article()
        var edit = PublishedArticleEdit(article)
        for path in ["/../test", "x?key", "a#b", "a/%2e%2e/b", "a\\b"] {
            edit.path = path
            #expect(throws: (any Error).self) { try edit.record(for: article, now: .now) }
        }
    }

    @Test func ownershipAndPublicationRestrictions() throws {
        let restricted = article(host: "author.pckt.blog")
        #expect(!restricted.canDelete)
        #expect(!restricted.canEdit)
        #expect(throws: (any Error).self) {
            try PublishedArticle.key(restricted.documentRecord, viewer: "did:plc:other", collection: PublishedArticle.document)
        }
        let orphan = PublishedArticle(documentRecord: restricted.documentRecord, publicationRecord: nil)
        #expect(orphan.canDelete)
        #expect(!orphan.canEdit)
    }

    @Test func atomicOffprintWrites() throws {
        let article = article(host: "offprint.app")
        let wrapper = RepoRecord<JSONValue>(
            uri: "at://\(viewer)/app.offprint.document.article/wrapper", cid: "wrapper",
            value: .object(["$type": .string(PublishedArticle.wrapper), "custom": .bool(true),
                            "document": .object(["uri": .string(article.id), "cid": .string("old")])])
        )
        var edit = PublishedArticleEdit(article)
        edit.path = "/changed"
        let replacement = try edit.record(for: article, now: .now)
        #expect(replacement.object?["path"] == .string("/a/3mabcdef23456-changed"))
        #expect(throws: (any Error).self) {
            try PublishedArticleStore.writes(article, viewer: viewer, replacement: replacement, wrappers: [])
        }
        let writes = try PublishedArticleStore.writes(article, viewer: viewer, replacement: replacement, wrappers: [wrapper])
        #expect(writes.count == 2)
        let updated = try #require(writes.last?.object?["value"]?.object)
        #expect(updated["custom"] == .bool(true))
        #expect(updated["document"]?.object?["cid"]?.string?.hasPrefix("bafyrei") == true)
        let deletes = try PublishedArticleStore.writes(article, viewer: viewer, replacement: nil, wrappers: [wrapper])
        #expect(deletes.count == 2)
        for item in deletes {
            #expect(item.object?["$type"] == .string("com.atproto.repo.applyWrites#delete"))
            #expect(item.object?["value"] == nil)
        }
    }
}
