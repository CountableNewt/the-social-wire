import Feeds
import Foundation
import Synchronization
import Testing
@testable import SocialWire

@MainActor
@Suite("Account and thread moderation")
struct SocialRelationshipTests {
    private let viewer = "did:plc:viewer"
    private let peer = "did:plc:peer"
    private let root = "at://did:plc:peer/app.bsky.feed.post/root"
    private let block = "at://did:plc:viewer/app.bsky.graph.block/one"

    private struct Call: Sendable, Equatable {
        let service: String
        let method: String
        let body: JSONValue
    }

    private final class Recorder: Sendable {
        let calls = Mutex<[Call]>([])
        func procedure(_ service: String, response: String = "{}") -> SocialModerationClient.Procedure {
            { method, body in
                let value = try JSONDecoder().decode(JSONValue.self, from: body)
                self.calls.withLock { $0.append(Call(service: service, method: method, body: value)) }
                return Data(response.utf8)
            }
        }
    }

    private func client(_ recorder: Recorder) -> SocialModerationClient {
        SocialModerationClient(
            viewerDID: viewer,
            appView: recorder.procedure("appview", response: ""),
            pds: recorder.procedure("pds", response: #"{"uri":"\#(block)","cid":"cid"}"#),
            moderation: recorder.procedure("moderation")
        )
    }

    private func profile(_ viewerState: String) -> Data {
        Data(#"{"feed":[{"post":{"author":{"did":"did:plc:peer","handle":"peer.test","viewer":\#(viewerState)}}}]}"#.utf8)
    }

    @Test("Mutes go to the AppView and never to the public repo")
    func mutes() async throws {
        let recorder = Recorder()
        for action in [SocialModerationAction.muteAccount(did: peer), .unmuteAccount(did: peer), .muteThread(rootURI: root), .unmuteThread(rootURI: root)] {
            try await client(recorder).perform(action)
        }
        #expect(recorder.calls.withLock { $0 } == [
            Call(service: "appview", method: "app.bsky.graph.muteActor", body: .object(["actor": .string(peer)])),
            Call(service: "appview", method: "app.bsky.graph.unmuteActor", body: .object(["actor": .string(peer)])),
            Call(service: "appview", method: "app.bsky.graph.muteThread", body: .object(["root": .string(root)])),
            Call(service: "appview", method: "app.bsky.graph.unmuteThread", body: .object(["root": .string(root)])),
        ])
    }

    @Test("Blocks are records in the viewer's repo, and only the viewer's own record is deleted")
    func blocks() async throws {
        let recorder = Recorder()
        #expect(try await client(recorder).perform(.blockAccount(did: peer)) == block)
        try await client(recorder).perform(.unblockAccount(did: peer, blockingURI: block))
        await #expect(throws: SocialModerationError.invalidBlockRecord) {
            try await client(recorder).perform(.unblockAccount(did: peer, blockingURI: "at://did:plc:peer/app.bsky.graph.listblock/one"))
        }
        let calls = recorder.calls.withLock { $0 }
        #expect(calls.map(\.method) == ["com.atproto.repo.createRecord", "com.atproto.repo.deleteRecord"])
        #expect(calls.allSatisfy { $0.service == "pds" })
        #expect(calls[0].body.object?["record"]?.object?["subject"] == .string(peer))
        #expect(calls[1].body.object?["rkey"] == .string("one"))
    }

    @Test("Reports send the subject and trimmed details to Bluesky Moderation")
    func reports() async throws {
        let recorder = Recorder()
        let subjects: [(SocialReportSubject, String)] = [
            (.account(did: peer), "com.atproto.admin.defs#repoRef"),
            (.post(uri: root, cid: "cid"), "com.atproto.repo.strongRef"),
            (.conversation(did: peer, id: "convo"), "chat.bsky.convo.defs#convoRef"),
            (.message(did: peer, conversationID: "convo", id: "message"), "chat.bsky.convo.defs#messageRef"),
        ]
        for (subject, _) in subjects {
            try await client(recorder).perform(.report(subject, reason: .spam, details: "  Spam  "))
        }
        let calls = recorder.calls.withLock { $0 }
        #expect(calls.allSatisfy { $0.service == "moderation" && $0.method == "com.atproto.moderation.createReport" })
        #expect(calls.map { $0.body.object?["subject"]?.object?["$type"]?.string } == subjects.map(\.1))
        #expect(calls[0].body.object?["reason"] == .string("Spam"))
        await #expect(throws: SocialModerationError.detailsTooLong) {
            try await client(recorder).perform(.report(subjects[0].0, reason: .other, details: String(repeating: "a", count: 2_001)))
        }
    }

    @Test("The viewer cannot moderate their own account")
    func ownAccount() async {
        let recorder = Recorder()
        for action in [SocialModerationAction.muteAccount(did: viewer), .blockAccount(did: viewer), .report(.account(did: viewer), reason: .spam, details: "")] {
            await #expect(throws: SocialModerationError.invalidAccount) { try await client(recorder).perform(action) }
        }
        #expect(recorder.calls.withLock { $0.isEmpty })
    }

    @Test("Nested AppView viewer state sets and clears relationships")
    func ingestion() {
        let store = PostManagementStore()
        store.ingest(profile(#"{"muted":true,"blocking":"\#(block)"}"#))
        #expect(store.relationships.relationship(with: peer) == SocialRelationship(isMuted: true, blockingURI: block))
        store.ingest(profile(#"{"following":"at://partial"}"#))
        #expect(store.relationships.relationship(with: peer).isMuted)
        store.ingest(profile(#"{"muted":true,"mutedByList":{"uri":"at://list"}}"#))
        #expect(store.relationships.relationship(with: peer) == SocialRelationship(isMuted: true, isMutedByList: true))
        store.ingest(profile(#"{"muted":false}"#))
        #expect(store.relationships.relationship(with: peer) == SocialRelationship())
    }

    @Test("A confirmed block survives stale responses until the AppView agrees")
    func staleResponses() {
        let store = PostManagementStore()
        let relationships = store.relationships
        relationships.confirm(.blockAccount(did: peer), blockingURI: block)
        store.ingest(profile(#"{"muted":false}"#))
        #expect(relationships.relationship(with: peer).blockingURI == block)
        store.ingest(profile(#"{"muted":false,"blocking":"\#(block)"}"#))
        // The AppView caught up, so a later change made elsewhere is believed.
        store.ingest(profile(#"{"muted":false}"#))
        #expect(!relationships.relationship(with: peer).isBlocked)

        store.ingest(profile(#"{"muted":true,"blocking":"\#(block)"}"#))
        relationships.confirm(.unblockAccount(did: peer, blockingURI: block))
        relationships.confirm(.unmuteAccount(did: peer))
        store.ingest(profile(#"{"muted":true,"blocking":"\#(block)"}"#))
        #expect(relationships.relationship(with: peer) == SocialRelationship())
        #expect(relationships.confirmedActions == 3)
    }

    @Test("Thread mutes are keyed by the root of a reply")
    func threads() {
        let store = PostManagementStore()
        func reply(_ muted: Bool) -> Data {
            Data(#"{"post":{"uri":"at://did:plc:a/app.bsky.feed.post/reply","author":{"did":"did:plc:a","handle":"a.test"},"record":{"text":"Hi","reply":{"root":{"uri":"\#(root)"}}},"viewer":{"threadMuted":\#(muted)}}}"#.utf8)
        }
        store.ingest(reply(true))
        #expect(store.relationships.isThreadMuted(rootURI: root))
        store.relationships.confirm(.unmuteThread(rootURI: root))
        store.ingest(reply(true))
        #expect(!store.relationships.isThreadMuted(rootURI: root))
    }

    @Test("Moderated account lists page, deduplicate, and drop reversed accounts")
    func accountLists() async throws {
        let model = ModeratedAccountsModel(list: .blocked)
        let request: AppServices.AppViewRequest = { method, query in
            #expect(method == "app.bsky.graph.getBlocks")
            return query["cursor"] == nil
                ? Data(#"{"cursor":"next","blocks":[{"did":"did:plc:peer","handle":"peer.test","viewer":{"blocking":"at://did:plc:viewer/app.bsky.graph.block/one"}}]}"#.utf8)
                : Data(#"{"blocks":[{"did":"did:plc:peer","handle":"peer.test"},{"did":"did:plc:b","handle":"b.test"}]}"#.utf8)
        }
        await model.load(request: request)
        await model.loadMore(request: request)
        #expect(model.accounts.map(\.did) == [peer, "did:plc:b"])
        #expect(model.cursor == nil)
        let first = try #require(model.accounts.first)
        #expect(model.reversal(for: first) == .unblockAccount(did: peer, blockingURI: block))
        model.remove(first)
        #expect(model.accounts.map(\.did) == ["did:plc:b"])
    }

    @Test("Missing permission asks for sign-in; other failures ask for a retry")
    func failures() {
        let action = SocialModerationAction.muteAccount(did: peer)
        #expect(SocialModerationMenuModel.failure(for: action, error: TimelineRequestError.authorizationRequired).requiresAuthorization)
        #expect(!SocialModerationMenuModel.failure(for: action, error: URLError(.timedOut)).requiresAuthorization)
    }
}
