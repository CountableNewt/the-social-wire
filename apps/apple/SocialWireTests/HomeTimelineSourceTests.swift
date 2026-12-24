import ATProtoCore
import Feeds
import Foundation
import Testing
@testable import SocialWire

@MainActor
struct HomeTimelineSourceTests {
    private struct Pages: TimelineSource {
        let first: [TimelinePost]
        let next: [TimelinePost]

        func timeline(cursor: String?, limit: Int) async throws -> TimelinePage {
            TimelinePage(posts: cursor == nil ? first : next, cursor: cursor == nil ? "next" : nil)
        }
    }

    private func post(_ id: Int, by actor: String? = nil) -> TimelinePost {
        TimelinePost(
            uri: "post-\(id)", cid: "cid", author: TimelineAuthor(did: "author", handle: "author"),
            text: "", createdAt: .distantPast,
            repostedBy: actor.map { TimelineAuthor(did: $0, handle: $0) }
        )
    }

    @Test func creditsAcrossLoadedPagesResetOnRefresh() async throws {
        let source = HomeTimelineSource(base: Pages(
            first: [post(1), post(1, by: "a")],
            next: [post(1, by: "a"), post(1, by: "b")]
        ))
        let model = TimelineModel(source: source)
        await model.load()
        let last = try #require(model.posts.last)
        await model.loadMore(after: last)
        #expect(model.posts.count == 1)
        #expect(source.reposters[last.uri]?.map(\.did) == ["a", "b"])
        await model.refresh()
        #expect(source.reposters[last.uri]?.map(\.did) == ["a"])
    }

    @Test func savedFeedMixPreservesFollowingAndAttribution() throws {
        let uri = try ATProtoCore.ATURI("at://did:plc:abc/app.bsky.feed.generator/one")
        let feed = PinnedFeed(uri: uri, name: "One")
        let mix = SavedFeedMix()
        let following = (1...8).map { post($0) }
        mix.append([(feed, TimelinePage(posts: [
            post(1, by: "a"), post(10), post(10, by: "b"), post(11)
        ], cursor: nil))], following: following)
        #expect(mix.groups?.flatMap(\.posts).map(\.uri) == [1,2,3,4,10,5,6,7,8,11].map { post($0).uri })
        #expect(mix.sources["post-10"] == feed)
        #expect(mix.sources["post-1"] == nil)
        #expect(mix.reposters["post-10"]?.map(\.did) == ["b"])
        mix.append([], following: following + [post(10)])
        #expect(mix.sources["post-10"] == nil)
        #expect(mix.groups?.flatMap(\.posts).filter { $0.uri == "post-10" }.count == 1)
        mix.reset()
        #expect(mix.groups == nil)
        #expect(mix.reposters.isEmpty)
    }

    @Test func includesUnpinnedSavedGeneratorsOnlyOnce() throws {
        let value = "at://did:plc:abc/app.bsky.feed.generator/one"
        let data = Data("""
        {"preferences":[{"$type":"app.bsky.actor.defs#savedFeedsPrefV2","items":[
          {"type":"feed","value":"\(value)","pinned":false},
          {"type":"feed","value":"\(value)","pinned":true},
          {"type":"timeline","value":"following","pinned":true}
        ]}]}
        """.utf8)
        #expect(try SavedFeedMix.savedGenerators(in: data).map(\.description) == [value])
    }

    @Test func generatorLookupUsesDisplayNameAndRejectsMissingNames() async throws {
        let uri = try ATProtoCore.ATURI("at://did:plc:abc/app.bsky.feed.generator/one")
        let feed = try await PinnedFeed.generator(uri) { method, parameters in
            #expect(method == "app.bsky.feed.getFeedGenerator")
            #expect(parameters["feed"] == uri.description)
            return Data(#"{"view":{"displayName":"Science","avatar":"https://example.com/a.png"}}"#.utf8)
        }
        #expect(feed.name == "Science")
        #expect(feed.avatarURL?.absoluteString == "https://example.com/a.png")
        await #expect(throws: URLError.self) {
            try await PinnedFeed.generator(uri) { _, _ in Data(#"{"view":{}}"#.utf8) }
        }
    }
}
