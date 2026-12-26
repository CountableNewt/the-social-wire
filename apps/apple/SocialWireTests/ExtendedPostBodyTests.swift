import Foundation
import Testing
@testable import SocialWire

@Suite("Extended Post Body")
@MainActor
struct ExtendedPostBodyTests {
    @Test("Ingests full Wafrn fullText HTML from timeline envelopes including blockquotes and links")
    func wafrnFullTextIngestion() throws {
        let store = PostManagementStore()
        let json = """
        {
          "feed": [{
            "post": {
              "uri": "at://did:plc:pvkptafwem32ws5sx3fvtwqa/app.bsky.feed.post/3n5bijcakrb2t",
              "record": {
                "$type": "app.bsky.feed.post",
                "text": "Anonymous asked: Would it be possible to send woots through linotype? I really want to use molten lead for something. \\n\\nPlease do create an issue for that on https://codeberg.org/wafrn/wafrn \\n\\nIt wouod be filter them by author…\\n\\nHere is the thing: its reusing code for the dashboard and feeds. B[...]",
                "fullText": "<p>anonymous <a href=\\"https://app.wafrn.net/fediverse/post/01a29e9f-5a84-73ea-9734-6e2f424ce590\\">asked</a> </p> <blockquote>Would it be possible to send woots through linotype? I really want to use molten lead for something. </blockquote> <p>Please do create an issue for that on <a href=\\"https://codeberg.org/wafrn/wafrn\\">https://codeberg.org/wafrn/wafrn</a> </p><p>It wouod be filter them by author…</p><p>Here is the thing: its reusing code for the dashboard and feeds. But the real problem is “how to make the ui for this nice”</p>"
              }
            }
          }]
        }
        """
        store.ingest(Data(json.utf8))
        let body = try #require(store.extendedBodies["at://did:plc:pvkptafwem32ws5sx3fvtwqa/app.bsky.feed.post/3n5bijcakrb2t"])
        #expect(body.plainText.contains("But the real problem is “how to make the ui for this nice”"))
        #expect(!body.plainText.contains("B[...]"))
        #expect(body.blocks.contains { block in
            if case .quote(let attributed) = block {
                return String(attributed.characters).contains("molten lead")
            }
            return false
        })
        if case .paragraph(let firstParagraph) = body.blocks.first {
            let linkURLs = firstParagraph.runs.compactMap(\.link)
            #expect(linkURLs == [URL(string: "https://app.wafrn.net/fediverse/post/01a29e9f-5a84-73ea-9734-6e2f424ce590")!])
        } else {
            Issue.record("Expected opening paragraph block")
        }
    }

    @Test("Ingests Bridgy Fed bridgyOriginalText on both top-level and quoted posts")
    func bridgyQuotedAndProfileLinks() throws {
        let store = PostManagementStore()
        let json = """
        {
          "feed": [{
            "post": {
              "uri": "at://did:plc:outer/app.bsky.feed.post/1",
              "record": {
                "$type": "app.bsky.feed.post",
                "text": "Short quote",
                "fullText": "<p>Short quote</p>"
              },
              "embed": {
                "$type": "app.bsky.embed.record#view",
                "record": {
                  "$type": "app.bsky.embed.record#viewRecord",
                  "uri": "at://did:plc:quoted/app.bsky.feed.post/long",
                  "value": {
                    "$type": "app.bsky.feed.post",
                    "text": "Truncated preview…",
                    "bridgyOriginalText": "<p>Truncated preview with <strong>full</strong> detail and <a href=\\"https://bsky.app/profile/did:plc:alice1234567890\\">@alice</a>.</p>"
                  }
                }
              }
            }
          }]
        }
        """
        store.ingest(Data(json.utf8))
        #expect(store.extendedBodies["at://did:plc:outer/app.bsky.feed.post/1"] == nil)
        let quotedBody = try #require(store.extendedBodies["at://did:plc:quoted/app.bsky.feed.post/long"])
        #expect(quotedBody.plainText.contains("Truncated preview with full detail and @alice."))
        if case .paragraph(let paragraph) = quotedBody.blocks.first {
            let links = paragraph.runs.compactMap(\.link)
            #expect(links.contains { $0.absoluteString == "quill://profile?did=did:plc:alice1234567890" })
        } else {
            Issue.record("Expected paragraph block")
        }
    }

    @Test("Strips unsafe markup and non-HTTPS links while honoring Mu post edits")
    func safetyAndEditPrecedence() throws {
        let unsafeRecord: [String: JSONValue] = [
            "$type": .string("app.bsky.feed.post"),
            "text": .string("Short…"),
            "fullText": .string(#"<p>Safe body <script>alert(1)</script><style>.x{}</style><a href="javascript:alert(1)">bad</a> and <a href="https://example.com/ok">good</a> with extra words.</p>"#),
        ]
        let body = try #require(ExtendedPostBody.resolve(record: unsafeRecord))
        #expect(!body.plainText.contains("alert(1)"))
        #expect(!body.plainText.contains(".x{}"))
        #expect(body.plainText.contains("Safe body bad and good with extra words."))
        if case .paragraph(let paragraph) = body.blocks.first {
            let links = paragraph.runs.compactMap(\.link)
            #expect(links == [URL(string: "https://example.com/ok")!])
        } else {
            Issue.record("Expected paragraph block")
        }

        let editedRecord: [String: JSONValue] = [
            "$type": .string("app.bsky.feed.post"),
            "text": .string("Edited text"),
            "originalText": .string("Original text"),
            "updatedAt": .string("2026-12-22T16:45:00Z"),
            "fullText": .string("<p>Stale much longer text that should not override edits.</p>"),
        ]
        #expect(ExtendedPostBody.resolve(record: editedRecord) == nil)
    }
}
