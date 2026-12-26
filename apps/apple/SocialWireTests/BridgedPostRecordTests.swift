import Feeds
import Foundation
import Testing
@testable import SocialWire

@Suite("Bridged Post Record")
@MainActor
struct BridgedPostRecordTests {
    @Test("Ingests full Wafrn fullText HTML from timeline envelopes with verified HTTPS links")
    func wafrnFullText() throws {
        let store = PostManagementStore()
        let json = """
        {
          "feed": [{
            "post": {
              "uri": "at://did:plc:pvkptafwem32ws5sx3fvtwqa/app.bsky.feed.post/3n5bijcakrb2t",
              "record": {
                "$type": "app.bsky.feed.post",
                "text": "Anonymous asked: Would it be possible to send woots through linotype? I really want to use molten lead for something. \\n\\nPlease do create an issue for that on https://codeberg.org/wafrn/wafrn \\n\\nIt wouod be filter them by author…\\n\\nHere is the thing: its reusing code for the dashboard and feeds. B[...]",
                "fediverseId": "https://app.wafrn.net/fediverse/post/01a29e9f-5a84-73ea-9734-6e2f424ce590",
                "fullText": "<p>anonymous <a href=\\"https://app.wafrn.net/fediverse/post/01a29e9f-5a84-73ea-9734-6e2f424ce590\\">asked</a> </p> <blockquote>Would it be possible to send woots through linotype? I really want to use molten lead for something. </blockquote> <p>Please do create an issue for that on <a href=\\"https://codeberg.org/wafrn/wafrn\\" rel=\\"noopener noreferrer\\" target=\\"_blank\\">https://codeberg.org/wafrn/wafrn</a> </p>\\n<p>It wouod be filter them by author…</p>\\n<p>Here is the thing: its reusing code for the dashboard and feeds. But the real problem is “how to make the ui for this nice”</p>"
              }
            }
          }]
        }
        """
        store.ingest(Data(json.utf8))
        let body = try #require(store.bridgedBodies["at://did:plc:pvkptafwem32ws5sx3fvtwqa/app.bsky.feed.post/3n5bijcakrb2t"])
        #expect(body.text.contains("But the real problem is “how to make the ui for this nice”"))
        #expect(!body.text.contains("B[...]"))
        let urls = body.facets.flatMap(\.features).compactMap { feature -> String? in
            if case .link(let uri) = feature { return uri }
            return nil
        }
        #expect(urls == [
            "https://app.wafrn.net/fediverse/post/01a29e9f-5a84-73ea-9734-6e2f424ce590",
            "https://codeberg.org/wafrn/wafrn",
        ])
    }

    @Test("Ingests Bridgy Fed originals on quoted posts with native preview facets and safe continuation links")
    func bridgyQuotedPost() throws {
        let store = PostManagementStore()
        let prefix = "@reader " + String(repeating: "🦋", count: 40)
        let json = """
        {
          "feed": [{
            "post": {
              "uri": "at://did:plc:outer/app.bsky.feed.post/1",
              "record": { "$type": "app.bsky.feed.post", "text": "Quoting" },
              "embed": {
                "$type": "app.bsky.embed.record#view",
                "record": {
                  "$type": "app.bsky.embed.record#viewRecord",
                  "uri": "at://did:plc:quoted/app.bsky.feed.post/long",
                  "value": {
                    "$type": "app.bsky.feed.post",
                    "text": "\(prefix) […]",
                    "facets": [{
                      "index": { "byteStart": 0, "byteEnd": 7 },
                      "features": [{ "$type": "app.bsky.richtext.facet#mention", "did": "did:plc:reader" }]
                    }],
                    "bridgyOriginalUrl": "https://social.example/@writer/1",
                    "bridgyOriginalText": "<p><a href=\\"https://social.example/@reader\\">@<span>reader</span></a> \(String(repeating: "🦋", count: 40)) says</p><blockquote><p>Cost &amp; details<br><a href=\\"https://example.com/tail\\"><span class=\\"invisible\\">https://</span>Tail</a></p></blockquote><script>alert(1)</script><a href=\\"javascript:alert(1)\\">Plain</a>"
                  }
                }
              }
            }
          }]
        }
        """
        store.ingest(Data(json.utf8))
        let body = try #require(store.bridgedBodies["at://did:plc:quoted/app.bsky.feed.post/long"])
        #expect(body.text == "\(prefix) says\n\nCost & details\nTail\n\nPlain")
        #expect(!body.text.contains("alert(1)"))
        #expect(body.facets.contains { $0.byteStart == 0 && $0.byteEnd == 7 && $0.features == [.mention(did: "did:plc:reader")] })
        #expect(body.facets.contains { $0.features == [.link(uri: "https://example.com/tail")] })
        #expect(!body.facets.contains { $0.features.contains { if case .link(let uri) = $0 { return uri.hasPrefix("javascript:") } else { return false } } })
    }

    @Test("Rejects mismatched originals, non-truncated posts, and stale originals on edited posts")
    func guards() {
        let mismatched: [String: JSONValue] = [
            "$type": .string("app.bsky.feed.post"),
            "text": .string("Preview [...]"),
            "fediverseId": .string("https://app.wafrn.net/fediverse/post/1"),
            "fullText": .string("<p>Completely different text</p>"),
        ]
        #expect(BridgedPostRecord.resolve(record: mismatched) == nil)

        let complete: [String: JSONValue] = [
            "$type": .string("app.bsky.feed.post"),
            "text": .string("Already complete"),
            "fediverseId": .string("https://app.wafrn.net/fediverse/post/2"),
            "fullText": .string("<p>Already complete and more</p>"),
        ]
        #expect(BridgedPostRecord.resolve(record: complete) == nil)

        let edited: [String: JSONValue] = [
            "$type": .string("app.bsky.feed.post"),
            "text": .string("Preview [...]"),
            "originalText": .string("Old"),
            "updatedAt": .string("2026-12-22T16:45:00Z"),
            "fediverseId": .string("https://app.wafrn.net/fediverse/post/3"),
            "fullText": .string("<p>Preview with more text</p>"),
        ]
        #expect(BridgedPostRecord.resolve(record: edited) == nil)
    }
}
