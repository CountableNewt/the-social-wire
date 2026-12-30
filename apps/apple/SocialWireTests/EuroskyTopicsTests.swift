import Foundation
import Testing
@testable import SocialWire

struct EuroskyTopicsTests {
    @Test func cleansTopicsAndComputesKeys() {
        #expect(EuroskyTopicTag.clean("  #Photo\t of\n the   Day  ") == "Photo of the Day")
        #expect(EuroskyTopicTag.clean("###Formula 1") == "Formula 1")
        #expect(EuroskyTopicTag.key(for: "Photo of the Day") == "photooftheday")
        #expect(EuroskyTopicTag.key(for: "#PhotoOfTheDay") == "photooftheday")
        #expect(EuroskyTopicTag.key(for: "Women's Health") == "womenshealth")
        #expect(EuroskyTopicTag.key(for: "Industry 4.0") == "industry40")

        let family = "👩\u{200D}👩\u{200D}👧"
        #expect(EuroskyTopicTag.clean("\u{200B}\(family)\u{200E}") == family)
    }

    @Test func parsesRootTagsAndIgnoresReplies() {
        let parsed = EuroskyTopicTag.topic(
            in: ["ordinary", "social.eurosky.topic:Photo of the Day", "social.eurosky.topic:Second"],
            isReply: false
        )
        #expect(parsed == EuroskyTopicTag.Parsed(display: "Photo of the Day", key: "photooftheday"))
        #expect(EuroskyTopicTag.topic(in: ["social.eurosky.topic:Photo of the Day"], isReply: true) == nil)
    }

    @Test func encodesTruncatesAndMergesTags() {
        #expect(EuroskyTopicTag.encode("  #Women's Health ") == "social.eurosky.topic:Women's Health")
        #expect(EuroskyTopicTag.encode("  ### ") == nil)
        let long = String(repeating: "a", count: 55)
        #expect(EuroskyTopicTag.encode(long) == "social.eurosky.topic:\(String(repeating: "a", count: 40))")

        let merged = EuroskyTopicTag.merge(
            existingTags: ["custom", "social.eurosky.topic:Old"],
            topic: "New Topic"
        )
        #expect(merged == ["custom", "social.eurosky.topic:New Topic"])
    }

    @Test func encodesAndDecodesRoutePayload() {
        let payload = EuroskyTopicTag.routePayload(for: "Photo of the Day")
        #expect(EuroskyTopicTag.topicFromRoutePayload(payload) == "Photo of the Day")
        #expect(EuroskyTopicTag.topicFromRoutePayload("photography") == nil)
    }

    @Test func draftFollowsHashtagsAndSkipsCashtags() {
        #expect(EuroskyTopicDraft.firstHashtag(in: "Watching $AAPL and #PhotoOfTheDay") == "PhotoOfTheDay")
        #expect(EuroskyTopicDraft.firstHashtag(in: "Only $NVDA here") == nil)

        var draft = EuroskyTopicDraft.empty
        draft.followFirstHashtag(in: "Hello #PhotoOfTheDay")
        #expect(draft == EuroskyTopicDraft(value: "PhotoOfTheDay", followsHashtag: true))

        draft.applyKnownSpelling("Photo of the Day")
        #expect(draft == EuroskyTopicDraft(value: "Photo of the Day", followsHashtag: true))

        draft.followFirstHashtag(in: "Hello #PhotoOfTheDay!")
        #expect(draft.value == "Photo of the Day")

        draft.choose("Formula 1")
        draft.followFirstHashtag(in: "#OtherTag")
        #expect(draft == EuroskyTopicDraft(value: "Formula 1", followsHashtag: false))
    }

    @Test func clientFetchesTrendsSearchTopicAndHandlesNotFound() async throws {
        let client = EuroskyTopicsClient { url in
            let response: (Int, String)
            if url.path.contains("social.eurosky.topic.getTrends") {
                response = (200, """
                {"lang":"en","trends":[{"topic":"photography","displayName":"Photography","postCount":42,"authorCount":19,"startedAt":"2026-12-29T12:00:00Z","status":"hot","link":"/search?q=Photography"}]}
                """)
            } else if url.path.contains("social.eurosky.topic.searchTopics") {
                response = (200, """
                {"topics":[{"topic":"photography","displayName":"Photography","tag":"social.eurosky.topic:Photography","postCount":500,"authorCount":120,"topicPostCount":30}]}
                """)
            } else if url.path.contains("social.eurosky.topic.getTopic") {
                response = (400, #"{"error":"TopicNotFound","message":"none"}"#)
            } else {
                response = (404, "{}")
            }
            let http = HTTPURLResponse(url: url, statusCode: response.0, httpVersion: nil, headerFields: nil)!
            return (Data(response.1.utf8), http)
        }

        let trends = try await client.trends(limit: 5)
        #expect(trends.lang == "en")
        #expect(trends.trends.first?.displayName == "Photography")
        #expect(trends.trends.first?.isHot == true)

        let results = try await client.searchTopics(query: "photo", limit: 5)
        #expect(results.count == 1)
        #expect(results.first?.topic == "photography")

        let missing = try await client.topic(named: "missing")
        #expect(missing == nil)

        let feedMissing = try await client.topic(forFeedURI: "at://did:plc:abc/app.bsky.feed.generator/t-123")
        #expect(feedMissing == nil)
        let nonFeed = try await client.topic(forFeedURI: "at://did:plc:abc/app.bsky.graph.list/123")
        #expect(nonFeed == nil)
    }

    @MainActor
    @Test func postManagementStoreIngestsRootTopicAndIgnoresReplyTopic() {
        let store = PostManagementStore()
        let payload = """
        {
          "feed": [
            {
              "post": {
                "uri": "at://did:plc:alice/app.bsky.feed.post/root1",
                "cid": "cid1",
                "record": {
                  "$type": "app.bsky.feed.post",
                  "text": "Hello",
                  "tags": ["social.eurosky.topic:Photo of the Day"]
                }
              }
            },
            {
              "post": {
                "uri": "at://did:plc:alice/app.bsky.feed.post/reply1",
                "cid": "cid2",
                "record": {
                  "$type": "app.bsky.feed.post",
                  "text": "Reply",
                  "tags": ["social.eurosky.topic:Ignored"],
                  "reply": {
                    "root": {"uri": "at://did:plc:alice/app.bsky.feed.post/root1", "cid": "cid1"},
                    "parent": {"uri": "at://did:plc:alice/app.bsky.feed.post/root1", "cid": "cid1"}
                  }
                }
              }
            }
          ]
        }
        """
        store.ingest(Data(payload.utf8))
        #expect(store.topics["at://did:plc:alice/app.bsky.feed.post/root1"] == EuroskyTopicTag.Parsed(display: "Photo of the Day", key: "photooftheday"))
        #expect(store.topics["at://did:plc:alice/app.bsky.feed.post/reply1"] == nil)
    }
}
