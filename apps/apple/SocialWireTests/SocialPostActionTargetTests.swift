import Foundation
import Testing
@testable import SocialWire

struct SocialPostActionTargetTests {
    private let uri = "at://did:plc:author/app.bsky.feed.post/post"

    private func data(cid: String = "cid", viewer: [String: JSONValue] = [:],
                      authorViewer: [String: JSONValue] = [:]) throws -> Data {
        try JSONEncoder().encode(JSONValue.object(["thread": .object([
            "$type": .string("app.bsky.feed.defs#threadViewPost"),
            "post": .object([
                "uri": .string(uri), "cid": .string(cid), "viewer": .object(viewer),
                "author": .object(["viewer": .object(authorViewer)])
            ])
        ])]))
    }

    @Test("Selected actor state determines undo actions")
    func selectedActorState() throws {
        let personal = try SocialPostActionTarget(data: data(), uri: uri, cid: "cid")
        #expect(!personal.isActive(.like))
        #expect(!personal.isActive(.repost))
        #expect(!personal.isActive(.bookmark))
        let delegate = try SocialPostActionTarget(data: data(viewer: [
            "like": .string("at://did:plc:delegate/app.bsky.feed.like/key"),
            "repost": .string("at://did:plc:delegate/app.bsky.feed.repost/key"),
            "bookmarked": .bool(true)
        ]), uri: uri, cid: "cid")
        #expect(delegate.isActive(.like))
        #expect(delegate.isActive(.repost))
        #expect(delegate.isActive(.bookmark))
        #expect(!delegate.isActive(.reply))
    }

    @Test("Changed posts and blocked or muted authors fail closed")
    func unavailableTargets() throws {
        #expect(throws: (any Error).self) {
            try SocialPostActionTarget(data: data(cid: "changed"), uri: uri, cid: "cid")
        }
        for viewer: [String: JSONValue] in [
            ["blocking": .string("at://block")], ["blockedBy": .bool(true)], ["muted": .bool(true)]
        ] {
            #expect(throws: (any Error).self) {
                try SocialPostActionTarget(data: data(authorViewer: viewer), uri: uri, cid: "cid")
            }
        }
    }

    @MainActor @Test("Reply and quote composers retain the explicitly selected author")
    func composerActor() {
        let model = PostComposerModel(postingAccountDID: "did:plc:delegate")
        #expect(model.drafts.first?.postingAccountDID == "did:plc:delegate")
        #expect(PostComposerModel().drafts.first?.postingAccountDID == nil)
    }
}
