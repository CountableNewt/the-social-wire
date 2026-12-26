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
}
