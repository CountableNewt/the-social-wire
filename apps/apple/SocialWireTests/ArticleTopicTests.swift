#if os(iOS) || canImport(Feeds)
import Foundation
import Testing
@testable import SocialWire

struct ArticleTopicTests {
    private func policy() throws -> SocialModerationSnapshot {
        try SocialModerationSnapshot(preferencesData: Data(#"{"preferences":[]}"#.utf8), activeLabelers: [], labelerData: [])
    }

    @Test(arguments: ArticleTopic.allCases)
    func usesSelectedAppView(_ topic: ArticleTopic) async throws {
        let stories = try await topic.load(request: { method, params in
            #expect(method == (topic == .circle ? "app.bsky.feed.getTimeline" : "app.bsky.feed.getFeed"))
            #expect(params["feed"] == topic.generator)
            #expect(params["limit"] == "100")
            return Data(#"{"feed":[]}"#.utf8)
        }, moderation: policy())
        #expect(stories.isEmpty)
    }

    @Test(arguments: ArticleTopic.Provider.allCases)
    func routesFeedAndLabelersTogether(_ provider: ArticleTopic.Provider) async throws {
        let preferences = Data(#"{"preferences":[]}"#.utf8)
        let result = try await provider.load(topic: .sports, preferences: preferences, labelers: ["did:label"]) { proxy, method, params in
            #expect(proxy == provider.proxy)
            #expect(OAuthScopePermissions.grants("rpc:\(method)?aud=*", contain: [provider.scope(method)]))
            if method == "app.bsky.labeler.getServices" {
                #expect(params["dids"] == "did:label")
                return Data(#"{"views":[{"creator":{"did":"did:label"}}]}"#.utf8)
            }
            #expect(method == "app.bsky.feed.getFeed")
            return Data(#"{"feed":[]}"#.utf8)
        }
        #expect(result.isEmpty)
    }

    @Test func missingLabelersBlockBlackskyWithoutFallback() async {
        await #expect(throws: CocoaError.self) {
            _ = try await ArticleTopic.Provider.blacksky.load(
                topic: .circle, preferences: Data(#"{"preferences":[]}"#.utf8), labelers: ["did:missing"]
            ) { proxy, method, _ in
                #expect(proxy == ContentProviderPreferences.blackskyProxy)
                #expect(method == "app.bsky.labeler.getServices")
                return Data(#"{"views":[]}"#.utf8)
            }
        }
    }

    @Test func savedFiltersAreScopedToAccountAndTopic() {
        #expect(ArticleTopic.finance.picksKey(viewer: "alice") != ArticleTopic.finance.picksKey(viewer: "bob"))
        #expect(ArticleTopic.finance.picksKey(viewer: "alice") != ArticleTopic.sports.picksKey(viewer: "alice"))
        #expect(ArticleTopic.circle.picksKey(viewer: "alice") == nil)
        let story = ArticleTopic.Story(id: "one", url: URL(string: "https://news.test")!, title: "News", summary: "$AAPL")
        #expect(story.matches("aapl"))
        #expect(!story.matches("MSFT"))
    }

    @Test func groupsSharesWithoutRevealingHiddenPosts() throws {
        let data = Data(#"""
        {"feed":[
          {"post":{"author":{"did":"did:1","handle":"one"},"embed":{"external":{"uri":"https://news.test/a?utm_source=ads","title":"Article"}}}},
          {"reason":{"by":{"did":"did:2","handle":"two"}},"post":{"author":{"did":"did:1","handle":"one"},"embed":{"external":{"uri":"https://news.test/a#top","title":"Article"}}}},
          {"post":{"author":{"did":"did:3","handle":"muted","viewer":{"muted":true}},"embed":{"external":{"uri":"https://news.test/b","title":"Muted"}}}},
          {"post":{"author":{"did":"did:4","handle":"four"},"embed":{"external":{"uri":"javascript:alert(1)","title":"Unsafe"}}}},
          {"post":{"author":{"did":"did:5","handle":"five"},"embed":{"external":{"uri":"https://news.test/c","title":"Single"}}}}
        ]}
        """#.utf8)
        let rows = try ArticleTopic.rank(data, moderation: policy())
        #expect(rows.map(\.title) == ["Article", "Single"])
        #expect(rows.first?.sharers.count == 2)
    }
}
#endif
