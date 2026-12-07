import Foundation
import Observation
import ReadStateCore

/// The scheduler owns the private copies and can confirm removal of its public records.
@MainActor
@Observable
final class ScheduledContentPrivacy {
    struct Actor {
        let did: String
        let slot: String
        let verify: @MainActor () async throws -> Result
    }

    enum Result: Equatable {
        case checking, verified(posts: Int, articles: Int), reconnect, signIn, unsupported, incomplete, unavailable(Int?)
    }

    private(set) var owner: String?
    private(set) var results: [String: Result] = [:]
    private(set) var request = 0
    @ObservationIgnored private var attempts: [String: UUID] = [:]
    @ObservationIgnored private var slots: [String: String] = [:]

    func reset() {
        results.removeAll()
        attempts.removeAll()
        slots.removeAll()
        owner = nil
    }

    func retry() {
        reset()
        request += 1
    }

    func verify(owner: String, actors: [Actor], current: @MainActor () -> Bool) async {
        guard current(), !Task.isCancelled else { return }
        if self.owner != owner {
            reset()
            self.owner = owner
        }
        let expectedSlots = Dictionary(uniqueKeysWithValues: actors.map { ($0.did, $0.slot) })
        for did in Array(slots.keys) where slots[did] != expectedSlots[did] {
            results.removeValue(forKey: did)
            attempts.removeValue(forKey: did)
        }
        slots = expectedSlots
        let revision = request
        for actor in actors {
            guard self.owner == owner, request == revision, current(), !Task.isCancelled else { return }
            guard slots[actor.did] == actor.slot, results[actor.did] == nil else { continue }
            let id = UUID()
            attempts[actor.did] = id
            results[actor.did] = .checking
            // A roster change cancels the view task, but a retained actor's check must still finish.
            let result = await Task { @MainActor in
                do { return try await actor.verify() }
                catch let error as PersonalSpaceRequestError where [401, 403].contains(error.status) { return .signIn }
                catch { return Result.unavailable(nil) }
            }.value
            guard attempts[actor.did] == id else { continue }
            attempts.removeValue(forKey: actor.did)
            guard current() else {
                results.removeValue(forKey: actor.did)
                return
            }
            results[actor.did] = result
        }
    }

    static func check(_ gateway: SocialWireGatewayClient, xrpc: XRPCClient, did: String) async throws -> Result {
        let body = try JSONEncoder().encode(["accountDid": did])
        let response = try await gateway.schedulingRequest(method: "at.skej.schedule.migratePrivate", body: body, expectedViewer: did)
        struct Failure: Decodable { let error: String }
        guard response.statusCode == 409,
              (try? JSONDecoder().decode(Failure.self, from: response.body).error) == "SchedulingNotConnectedNoJobs"
        else { return decode(response) }
        // Accounts that have never scheduled anything can verify empty inventories using their own login.
        let collection = "at.skej.schedule"
        let publicPage = try await xrpc.listGenericRecords(repo: did, collection: collection, limit: 1)
        guard publicPage.records.isEmpty, publicPage.cursor == nil else { return .reconnect }
        let space = try await xrpc.personalSpaceClient()
        guard space.did == did else { throw ReadStateSyncFailure.accountChanged }
        guard try await space.ensure() != nil else { return .unsupported }
        for name in [collection, "app.thesocialwire.scheduleRevision", "community.lexicon.calendar.event"] {
            let page = try await space.listRecords(collection: name)
            guard page.records.isEmpty, page.cursor == nil else { return .reconnect }
        }
        let calendar = "community.lexicon.calendar.event"
        var cursor: String?
        var seen = Set<String>()
        repeat {
            let page = try await xrpc.listGenericRecords(repo: did, collection: calendar, limit: 100, cursor: cursor)
            for record in page.records {
                guard record.uri.hasPrefix("at://\(did)/\(calendar)/"),
                      record.value.object?["$type"]?.string == calendar,
                      !hasScheduleLink(record.value) else { return .reconnect }
            }
            cursor = page.cursor
            if let cursor {
                guard !cursor.isEmpty, seen.insert(cursor).inserted, seen.count < 1000 else { return .incomplete }
            }
        } while cursor != nil
        return .verified(posts: 0, articles: 0)
    }

    static func hasScheduleLink(_ event: JSONValue) -> Bool {
        guard let links = event.object?["uris"] else { return false }
        guard let items = links.array else { return true }
        return items.contains { item in
            guard let uri = item.object?["uri"]?.string else { return true }
            return uri.hasPrefix("at://") && uri.contains("/at.skej.schedule/")
        }
    }

    static func decode(_ response: GatewayHTTPResult) -> Result {
        struct Receipt: Decodable {
            let verified: Bool
            let privateScheduledPosts, privateScheduledArticles, publicRemaining: Int
        }
        struct Failure: Decodable { let error: String }
        if (200..<300).contains(response.statusCode) {
            guard let receipt = try? JSONDecoder().decode(Receipt.self, from: response.body), receipt.verified,
                  receipt.privateScheduledPosts >= 0, receipt.privateScheduledArticles >= 0, receipt.publicRemaining == 0
            else { return .incomplete }
            return .verified(posts: receipt.privateScheduledPosts, articles: receipt.privateScheduledArticles)
        }
        switch try? JSONDecoder().decode(Failure.self, from: response.body).error {
        case "AccountNeedsReauth", "SchedulingNotConnectedNoJobs": return .reconnect
        case "PersonalSpaceUnsupported": return .unsupported
        default: return .unavailable(response.statusCode)
        }
    }

    static func connectionURL(for did: String) -> URL? {
        var components = URLComponents(url: SocialWireAPIEnvironment.baseURL.appending(path: "/oauth/scheduling/start"), resolvingAgainstBaseURL: false)
        components?.queryItems = [URLQueryItem(name: "accountDid", value: did)]
        return components?.url
    }
}

@MainActor
extension SocialWireAppModel {
    var schedulePrivacyScope: [String] {
        guard let owner = self.viewerDID else { return [] }
        let personal = [owner, self.authService.loginIdentity.uuidString]
#if os(iOS)
        return personal + self.delegatedAccounts(for: owner).accounts.map(\.record.slot)
#else
        return personal
#endif
    }

    func verifySchedulePrivacy(force: Bool = false) async {
        guard let owner = self.viewerDID else { return }
        if force { scheduledContentPrivacy.retry() }
        let identity = authService.loginIdentity
        var actors = [ScheduledContentPrivacy.Actor(did: owner, slot: identity.uuidString) {
            try await ScheduledContentPrivacy.check(self.gateway, xrpc: self.xrpc, did: owner)
        }]
#if os(iOS)
        let linked = self.delegatedAccounts(for: owner)
        actors += linked.accounts.map { account in
                ScheduledContentPrivacy.Actor(did: account.did, slot: account.record.slot) {
                    guard linked.isCurrent(account) else { throw CancellationError() }
                    await account.restoreSession()
                    try Task.checkCancellation()
                    guard linked.isCurrent(account) else { throw CancellationError() }
                    guard account.isSignedIn else { return .signIn }
                    let gateway = SocialWireGatewayClient(auth: account.auth, xrpc: account.xrpc)
                    return try await ScheduledContentPrivacy.check(gateway, xrpc: account.xrpc, did: account.did)
                }
            }
#endif
        await self.scheduledContentPrivacy.verify(owner: owner, actors: actors) {
            self.viewerDID == owner && self.authService.loginIdentity == identity
        }
    }
}
