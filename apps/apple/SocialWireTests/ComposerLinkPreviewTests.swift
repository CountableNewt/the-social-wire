import Feeds
import Foundation
import Testing
@testable import SocialWire

@Suite("Composer link previews")
@MainActor
struct ComposerLinkPreviewTests {
    @Test("Removing a preview keeps the link and does not restore it while editing")
    func dismissPreview() async throws {
        let model = PostComposerModel()
        let id = model.activeDraftID
        let url = try #require(URL(string: "https://example.com/article"))
        let resolver: AppServices.LinkPreviewResolver = { url in
            ComposerLinkPreview(
                embed: TimelineExternalEmbed(uri: url, title: "Article", description: "Summary"),
                attachment: PostExternalAttachment(uri: url, title: "Article", description: "Summary")
            )
        }
        model.updateText("Read \(url.absoluteString)", for: id)
        await model.resolveLinkPreview(for: id, using: resolver)
        #expect(model.linkPreview(for: id)?.uri == url)

        model.removeLinkPreview(for: id)
        model.updateText("Read this \(url.absoluteString)", for: id)
        await model.resolveLinkPreview(for: id, using: resolver)
        #expect(model.linkPreview(for: id) == nil)
        #expect(model.text(for: id).contains(url.absoluteString))

        let next = try #require(URL(string: "https://example.com/other"))
        model.updateText("Read \(next.absoluteString)", for: id)
        await model.resolveLinkPreview(for: id, using: resolver)
        #expect(model.linkPreview(for: id)?.uri == next)
    }

    @Test("A pending preview cannot undo removal")
    func pendingPreview() async throws {
        let model = PostComposerModel()
        let id = model.activeDraftID
        let url = try #require(URL(string: "https://example.com/article"))
        model.updateText(url.absoluteString, for: id)
        let task = Task {
            await model.resolveLinkPreview(for: id) { url in
                try? await Task.sleep(for: .milliseconds(150))
                return ComposerLinkPreview(
                    embed: TimelineExternalEmbed(uri: url, title: "Article", description: ""),
                    attachment: PostExternalAttachment(uri: url, title: "Article", description: "")
                )
            }
        }
        try await Task.sleep(for: .milliseconds(550))
        model.removeLinkPreview(for: id)
        await task.value
        #expect(model.linkPreview(for: id) == nil)
    }

    @Test("Pasting a Bluesky post link from any client resolves as a quote instead of a link preview")
    func pastedBlueskyLinkBecomesQuote() async throws {
        let parent = TimelinePost(
            uri: "at://did:plc:alice/app.bsky.feed.post/parent",
            cid: "bafyparent",
            author: TimelineAuthor(did: "did:plc:alice", handle: "alice.test"),
            text: "Parent post",
            createdAt: .now
        )
        let quoted = TimelinePost(
            uri: "at://did:plc:bob/app.bsky.feed.post/3l2abc456def7",
            cid: "bafyquoted",
            author: TimelineAuthor(did: "did:plc:bob", handle: "bob.test"),
            text: "Quoted from Deer",
            createdAt: .now
        )
        let model = PostComposerModel(context: .reply(parent))
        let id = model.activeDraftID
        let url = try #require(URL(string: "https://deer.social/profile/bob.test/post/3l2abc456def7"))
        actor CallRecorder {
            private(set) var called = false
            func markCalled() { called = true }
        }
        let linkPreviewCalls = CallRecorder()

        model.updateText("Check this \(url.absoluteString)", for: id)
        await model.resolveLinkPreview(
            for: id,
            using: { _ in
                await linkPreviewCalls.markCalled()
                return nil
            },
            quotedPostResolver: { link in
                #expect(link.actor == "bob.test")
                #expect(link.rkey == "3l2abc456def7")
                return quoted
            }
        )

        #expect(await linkPreviewCalls.called == false)
        #expect(model.linkPreview(for: id) == nil)
        #expect(model.quotedPost(for: id) == quoted)

        // Deleting the raw URL keeps the attached quote.
        model.updateText("My reply", for: id)
        #expect(model.quotedPost(for: id) == quoted)

        // Publishing sends both reply ancestry and the inline quote record embed.
        actor RecordedPost {
            private(set) var body: Data?
            func set(_ data: Data) { body = data }
        }
        let recorded = RecordedPost()
        await model.send(using: { _ in
            MarkdownPostActionSource(
                sessionDID: { "did:plc:viewer" },
                procedure: { _, body in
                    await recorded.set(body)
                    return Data(#"{"uri":"at://did:plc:viewer/app.bsky.feed.post/replyquote","cid":"bafyreplyquote"}"#.utf8)
                },
                blobUpload: nil
            )
        })
        let sentBody = try #require(await recorded.body)
        let envelope = try #require(JSONSerialization.jsonObject(with: sentBody) as? [String: Any])
        let record = try #require(envelope["record"] as? [String: Any])
        let reply = try #require(record["reply"] as? [String: Any])
        let replyParent = try #require(reply["parent"] as? [String: Any])
        let embed = try #require(record["embed"] as? [String: Any])
        let embedRecord = try #require(embed["record"] as? [String: Any])
        #expect(replyParent["uri"] as? String == parent.uri)
        #expect(embed["$type"] as? String == "app.bsky.embed.record")
        #expect(embedRecord["uri"] as? String == quoted.uri)
        #expect(embedRecord["cid"] as? String == quoted.cid)

        // Removing the quote clears it.
        model.removeQuotedPost(for: id)
        #expect(model.quotedPost(for: id) == nil)
    }

    @Test("Parses Bluesky post links across clients and rejects invalid URLs")
    func parsesMultiClientBlueskyLinks() {
        let did = "did:plc:z72i7hdynmk6r22z27h6tvur"
        let rkey = "3l2abc456def7"
        for raw in [
            "https://bsky.app/profile/alice.bsky.social/post/\(rkey)",
            "https://deer.social/profile/alice.bsky.social/post/\(rkey)",
            "https://blacksky.community/profile/alice.bsky.social/post/\(rkey)",
            "https://witchsky.app/profile/alice.bsky.social/post/\(rkey)",
            "https://useouranos.app/dashboard/user/alice.bsky.social/post/\(rkey)",
            "https://deck.blue/#/profile/alice.bsky.social/post/\(rkey)",
            "https://skyview.social/?url=https%3A%2F%2Fbsky.app%2Fprofile%2Falice.bsky.social%2Fpost%2F\(rkey)",
        ] {
            let parsed = BlueskyPostLink.parse(raw)
            #expect(parsed?.actor == "alice.bsky.social", "Expected actor for \(raw)")
            #expect(parsed?.rkey == rkey, "Expected rkey for \(raw)")
        }

        for raw in [
            "https://klearsky.pages.dev/#/post?uri=at://\(did)/app.bsky.feed.post/\(rkey)",
            "https://thesocialwire.app/social/post?uri=at%3A%2F%2F\(did)%2Fapp.bsky.feed.post%2F\(rkey)",
            "https://pdsls.dev/at://\(did)/app.bsky.feed.post/\(rkey)",
            "https://pdsls.dev/at:/\(did)/app.bsky.feed.post/\(rkey)",
            "https://pdsls.dev/at/\(did)/app.bsky.feed.post/\(rkey)",
            "at://\(did)/app.bsky.feed.post/\(rkey)",
        ] {
            let parsed = BlueskyPostLink.parse(raw)
            #expect(parsed?.actor == did, "Expected DID for \(raw)")
            #expect(parsed?.rkey == rkey, "Expected rkey for \(raw)")
        }

        for invalid in [
            "https://bsky.app/profile/alice.bsky.social",
            "https://bsky.app/profile/alice.bsky.social/post/\(rkey)/liked-by",
            "https://example.com/profile/alice/post/\(rkey)",
            "https://user:pass@bsky.app/profile/alice.bsky.social/post/\(rkey)",
            "https://bsky.app/profile/alice.bsky.social/post/%2Funsafe",
            "at://\(did)/app.bsky.feed.like/\(rkey)",
        ] {
            #expect(BlueskyPostLink.parse(invalid) == nil, "Expected nil for \(invalid)")
        }
    }
}
