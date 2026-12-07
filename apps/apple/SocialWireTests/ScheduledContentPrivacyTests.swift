import Foundation
import Testing
@testable import SocialWire

@Suite("Scheduled content privacy")
@MainActor
struct ScheduledContentPrivacyTests {
    private func decode(_ json: String, status: Int = 200) -> ScheduledContentPrivacy.Result {
        ScheduledContentPrivacy.decode(GatewayHTTPResult(statusCode: status, etagHeader: nil, requestIdHeader: nil, body: Data(json.utf8)))
    }

    @Test("Verification requires explicit private counts and an empty public collection")
    func receipts() {
        #expect(decode(#"{"verified":true,"privateScheduledPosts":2,"privateScheduledArticles":1,"publicRemaining":0}"#) == .verified(posts: 2, articles: 1))
        #expect(decode(#"{"verified":true,"privateScheduledPosts":2,"privateScheduledArticles":1,"publicRemaining":1}"#) == .incomplete)
        #expect(decode(#"{"verified":false,"privateScheduledPosts":2,"privateScheduledArticles":1,"publicRemaining":0}"#) == .incomplete)
        #expect(decode(#"{"privateScheduledPosts":0,"publicRemaining":0}"#) == .incomplete)
        #expect(decode(#"{"error":"AccountNeedsReauth"}"#, status: 409) == .reconnect)
        #expect(decode(#"{"error":"PersonalSpaceUnsupported"}"#, status: 409) == .unsupported)
        #expect(decode("{}", status: 500) == .unavailable(500))
    }

    @Test("Account results are independent and manual verification checks each account afresh")
    func accountScope() async {
        let model = ScheduledContentPrivacy()
        var calls = 0
        let accounts = [
            ScheduledContentPrivacy.Actor(did: "primary", slot: "personal") { calls += 1; return .verified(posts: 1, articles: 0) },
            ScheduledContentPrivacy.Actor(did: "delegate", slot: "slot") { calls += 1; return .reconnect }
        ]
        await model.verify(owner: "primary", actors: accounts) { true }
        await model.verify(owner: "primary", actors: accounts) { true }
        #expect(calls == 2)
        #expect(model.results["primary"] == .verified(posts: 1, articles: 0))
        #expect(model.results["delegate"] == .reconnect)
        model.retry()
        await model.verify(owner: "primary", actors: accounts) { true }
        #expect(calls == 4)
        await model.verify(owner: "primary", actors: [accounts[0]]) { true }
        #expect(model.results["delegate"] == nil)
        await model.verify(owner: "other", actors: []) { true }
        #expect(model.results.isEmpty)
    }

    @Test("Calendar holds and their revisions stay outside the migration")
    func excludesCalendar() throws {
        let revision = "app.thesocialwire.scheduleRevision"
        #expect(!PersonalSpaceClient.migrationCollections.contains("community.lexicon.calendar.event"))
        #expect(try !PersonalSpaceClient.includesMigrationRecord(collection: revision,
            value: .object(["$type": .string(revision), "collection": .string("community.lexicon.calendar.event")])))
        #expect(try PersonalSpaceClient.includesMigrationRecord(collection: revision,
            value: .object(["$type": .string(revision), "collection": .string("at.skej.schedule")])))
    }

    @Test("A missing delegate Space grant directs reauthorization to the affected account")
    func missingDelegateGrant() async {
        let privacy = ScheduledContentPrivacy()
        let actor = ScheduledContentPrivacy.Actor(did: "delegate", slot: "slot") {
            throw PersonalSpaceRequestError(status: 403, code: "InsufficientScope")
        }
        await privacy.verify(owner: "primary", actors: [actor]) { true }
        #expect(privacy.results == ["delegate": .signIn])
    }

    @Test("Adding a delegate during verification keeps the personal receipt")
    func rosterChange() async {
        let model = ScheduledContentPrivacy()
        var release: CheckedContinuation<Void, Never>?
        var calls = 0
        let primary = ScheduledContentPrivacy.Actor(did: "primary", slot: "primary") {
            calls += 1
            await withCheckedContinuation { release = $0 }
            return .verified(posts: 1, articles: 0)
        }
        let delegate = ScheduledContentPrivacy.Actor(did: "delegate", slot: "delegate") {
            .verified(posts: 0, articles: 1)
        }
        let initial = Task { await model.verify(owner: "primary", actors: [primary]) { true } }
        while release == nil { await Task.yield() }
        initial.cancel()
        await model.verify(owner: "primary", actors: [primary, delegate]) { true }
        release?.resume()
        await initial.value
        #expect(calls == 1)
        #expect(model.results["primary"] == .verified(posts: 1, articles: 0))
        #expect(model.results["delegate"] == .verified(posts: 0, articles: 1))
    }

    @Test("A response arriving after a viewer switch cannot declare successful cleanup")
    func accountSwitch() async {
        let model = ScheduledContentPrivacy()
        var current = true
        let actor = ScheduledContentPrivacy.Actor(did: "primary", slot: "slot") {
            current = false
            return .verified(posts: 0, articles: 0)
        }
        await model.verify(owner: "primary", actors: [actor]) { current }
        #expect(model.results.isEmpty)
    }
}
