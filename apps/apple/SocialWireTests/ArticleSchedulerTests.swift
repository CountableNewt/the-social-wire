import Testing
@testable import SocialWire

@MainActor
struct ArticleSchedulerTests {
    @Test func tagsPreserveExistingValuesAndEnforceByteLimits() throws {
        let tags = try ArticleTagsField.validated(["a,b"], adding: "swift, apple, swift ")
        #expect(tags == ["a,b", "swift", "apple"])
        #expect(throws: SocialWireError.self) {
            try ArticleTagsField.validated([], adding: String(repeating: "🙂", count: 65))
        }
    }

    @Test func scheduleEligibility() {
        func draft(_ text: String, _ fields: [String: JSONValue] = [:]) -> PrivateArticleDraft {
            PrivateArticleDraft(id: "draft", title: "Story", markdown: text, updatedAt: "", revision: 1,
                                payload: fields, attachments: [])
        }
        #expect(ArticleScheduler.supports(draft("A [link](https://example.com)")))
        for text in ["![photo](image)", "article-asset://id", "BLOB:url", "data:image/jpeg"] {
            #expect(!ArticleScheduler.supports(draft(text)))
        }
        for key in ["coverAssetId", "scheduleRecordKey", "publishedUri", "publishingRecordKey"] {
            #expect(!ArticleScheduler.supports(draft("Body", [key: .string("existing")])))
        }
    }
}
