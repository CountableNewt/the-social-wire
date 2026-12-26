import Foundation

/// Mutes are private AppView state, blocks are public records in the viewer's repo, and
/// reports go to Bluesky Moderation.
struct SocialModerationClient: Sendable {
    typealias Procedure = @Sendable (_ method: String, _ body: Data) async throws -> Data

    static let maximumDetailsLength = 2_000
    static let blockCollection = "app.bsky.graph.block"

    let viewerDID: String
    let appView: Procedure
    let pds: Procedure
    let moderation: Procedure

    /// Returns the new block record's URI, which the AppView does not index immediately.
    @discardableResult
    func perform(_ action: SocialModerationAction) async throws -> String? {
        switch action {
        case let .muteAccount(did):
            try requireOtherAccount(did)
            try await send("app.bsky.graph.muteActor", ["actor": did])
        case let .unmuteAccount(did):
            try requireOtherAccount(did)
            try await send("app.bsky.graph.unmuteActor", ["actor": did])
        case let .muteThread(rootURI):
            try requirePost(rootURI)
            try await send("app.bsky.graph.muteThread", ["root": rootURI])
        case let .unmuteThread(rootURI):
            try requirePost(rootURI)
            try await send("app.bsky.graph.unmuteThread", ["root": rootURI])
        case let .blockAccount(did):
            try requireOtherAccount(did)
            guard let uri = try await records.toggle(
                collection: Self.blockCollection, existingRecordURI: nil, record: ["subject": did]
            ) else { throw URLError(.cannotParseResponse) }
            return uri
        case let .unblockAccount(did, blockingURI):
            try requireOtherAccount(did)
            let prefix = "at://\(viewerDID)/\(Self.blockCollection)/"
            guard blockingURI.hasPrefix(prefix), !blockingURI.dropFirst(prefix.count).isEmpty,
                  !blockingURI.dropFirst(prefix.count).contains("/") else {
                throw SocialModerationError.invalidBlockRecord
            }
            _ = try await records.toggle(collection: Self.blockCollection, existingRecordURI: blockingURI, record: [:])
        case let .report(subject, reason, details):
            try await report(subject, reason: reason, details: details)
        }
        return nil
    }

    private var records: SocialRecordWriter {
        SocialRecordWriter(did: viewerDID, procedure: pds)
    }

    private func report(_ subject: SocialReportSubject, reason: SocialReportReason, details: String) async throws {
        switch subject {
        case let .account(did), let .conversation(did, _), let .message(did, _, _): try requireOtherAccount(did)
        case let .post(uri, _): try requirePost(uri)
        }
        let details = details.trimmingCharacters(in: .whitespacesAndNewlines)
        guard details.count <= Self.maximumDetailsLength else { throw SocialModerationError.detailsTooLong }
        var body: [String: Any] = ["reasonType": reason.rawValue, "subject": subject.payload]
        if !details.isEmpty { body["reason"] = details }
        _ = try await moderation(
            "com.atproto.moderation.createReport",
            JSONSerialization.data(withJSONObject: body)
        )
    }

    private func send(_ method: String, _ body: [String: String]) async throws {
        _ = try await appView(method, JSONEncoder().encode(body))
    }

    private func requireOtherAccount(_ did: String) throws {
        guard did.hasPrefix("did:"), did != viewerDID else { throw SocialModerationError.invalidAccount }
    }

    private func requirePost(_ uri: String) throws {
        guard uri.hasPrefix("at://did:"), uri.contains("/app.bsky.feed.post/") else {
            throw SocialModerationError.invalidThread
        }
    }
}
