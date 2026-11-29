import Foundation
import Testing
@testable import SocialWire

@Suite("Live Articles")
struct LiveArticleTests {
    private let created = SkejScheduleTime.parse("2026-11-26T15:04:05.678Z")!

    @Test("Record keys and headings match web for the same inputs")
    func matchesWebVectors() throws {
        // Generated with web articleDraftRecordKey / formatLiveTimestamp.
        #expect(LiveRecordKey.make(operationID: "op-123", createdAt: created) == "3n37x2nfzsd2z")
        let chicago = try #require(TimeZone(identifier: "America/Chicago"))
        #expect(LiveTimestamp.heading(for: created, format: .time12, timeZone: chicago) == "09:04 AM")
        #expect(LiveTimestamp.heading(for: created, format: .dateTime, timeZone: chicago) == "2026-11-26 09:04")
        #expect(LiveTimestamp.heading(for: created, format: .time24, timeZone: chicago) == "09:04")
    }

    @Test("Publication hosts are detected from theme hints and domains")
    func hostDetection() throws {
        let offprint = try #require(LiveArticlePublication(uri: "at://did:plc:me/site.standard.publication/a",
            record: ["name": .string("Notes"), "url": .string("https://me.offprint.app/")]))
        #expect(offprint.host == .offprint)
        #expect(offprint.url == "https://me.offprint.app")
        let pckt = try #require(LiveArticlePublication(uri: "at://did:plc:me/site.standard.publication/b",
            record: ["name": .string("Blog"), "url": .string("https://me.pckt.blog")]))
        #expect(!pckt.isEditable)
        #expect(LiveArticlePublication(uri: "at://did:plc:me/site.standard.publication/c",
            record: ["name": .string("Insecure"), "url": .string("http://example.com")]) == nil)
    }

    @Test("Offprint updates append a heading and text block to existing items")
    func offprintAppends() throws {
        let first = try LiveArticleContent.append(host: .offprint, previous: nil, heading: "09:04", text: "Doors open",
                                                  media: nil, authorDID: "did:plc:me")
        let second = try LiveArticleContent.append(host: .offprint, previous: first, heading: "09:10", text: "Keynote",
                                                   media: nil, authorDID: "did:plc:me")
        guard case .array(let items) = second["items"] else { Issue.record("Missing items"); return }
        #expect(second["$type"] == .string("app.offprint.content"))
        #expect(items.count == 4)
        #expect(items.last == .object(["$type": .string("app.offprint.block.text"), "plaintext": .string("Keynote")]))
    }

    @Test("Markdown updates stay literal and refuse blob-backed content")
    func markpubEscapesAndGuards() throws {
        let content = try LiveArticleContent.append(host: .markpub, previous: nil, heading: "09:04", text: "*Not bold*",
                                                    media: nil, authorDID: "did:plc:me")
        guard case .object(let text) = content["text"], case .string(let markdown) = text["markdown"] else {
            Issue.record("Missing markdown"); return
        }
        #expect(markdown == "## 09:04\n\n\\*Not bold\\*")
        let blobBacked: [String: JSONValue] = ["$type": .string("at.markpub.markdown"),
                                               "text": .object(["textBlob": .string("x")])]
        #expect(throws: LivePostError.articleNotAppendable) {
            try LiveArticleContent.append(host: .markpub, previous: blobBacked, heading: "h", text: "t", media: nil, authorDID: "did:plc:me")
        }
    }

    @Test("Mentions resolve to DID facets and unresolved handles stay text")
    func mentionFacets() async {
        let facets = await PostFacetEncoder.facets(for: "Hi @alice.bsky.social and @nobody.example") { handle in
            handle == "alice.bsky.social" ? "did:plc:alice" : nil
        }
        #expect(facets.count == 1)
        guard case .object(let facet) = facets.first, case .array(let features) = facet["features"],
              case .object(let feature) = features.first, case .object(let index) = facet["index"] else {
            Issue.record("Missing mention facet"); return
        }
        #expect(feature["did"] == .string("did:plc:alice"))
        #expect(index["byteStart"] == .number(3))
        #expect(index["byteEnd"] == .number(21))
    }
}
