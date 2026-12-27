import Foundation

@MainActor
struct ArticleScheduler {
    let xrpc: XRPCClient
    let gateway: SocialWireGatewayClient
    let viewer: String

    static func supports(_ draft: PrivateArticleDraft) -> Bool {
        !draft.isLocked && draft.payload["coverAssetId"] == nil && draft.attachments.isEmpty
            && !draft.markdown.contains("![")
            && !["article-asset:", "blob:", "data:"].contains { draft.markdown.lowercased().contains($0) }
    }

    func schedule(_ draft: PrivateArticleDraft, at date: Date) async throws {
        let scheduled = try SkejScheduleTime.validate(date)
        let client = SkejSchedulingClient(gateway: gateway, viewerDID: viewer, resolveHandle: { _ in nil })
        guard try await client.isConnected() else { throw SkejSchedulingError.needsConnection }
        let space = try await xrpc.personalSpaceClient()
        let reader = PrivateArticleDraftReader(client: space)
        guard space.did == viewer, let current = try await reader.drafts().first(where: { $0.id == draft.id }),
              current.revision == draft.revision, current.payload == draft.payload, Self.supports(current),
              let created = current.payload["createdAt"]?.string, let site = current.payload["publicationUri"]?.string,
              try await ArticlePublicationReader(xrpc: xrpc).publications(viewer: viewer).contains(where: {
                  $0.id == site && $0.isExternalEditingSupported && $0.supportsMarkdownPublishing
              }) else {
            throw SocialWireError.badResponse("Refresh the draft and select a publication that supports Markdown scheduling.")
        }
        let key = try ArticlePublicationKey.make(draftID: current.id, createdAt: created)
        var document = try ArticlePublisher(xrpc: xrpc).makeRecord(current, site: site)
        document["publishedAt"] = .string(scheduled)
        document["updatedAt"] = .string(scheduled)
        guard try await !client.list().contains(where: {
            $0.isArticle && $0.record["publishRkey"] == .string(key) && $0.status != .canceled
        }) else { throw SocialWireError.badResponse("This article already has a schedule. Check Scheduled Posts.") }

        // Record intent before contacting Skej. A lost response must never unlock a second publish.
        let writer = PrivateArticleDraftWriter(client: space)
        let claim = UUID().uuidString.lowercased()
        let now = SkejScheduleTime.string(.now)
        _ = try SkejScheduleTime.validate(date)
        try await writer.claimPublication(current, recordKey: key, claimID: claim, timestamp: now, isSchedule: true)
        guard let claimed = try await reader.drafts().first(where: { $0.id == draft.id }),
              claimed.revision == current.revision + 1, claimed.payload["publicationClaimId"] == .string(claim),
              claimed.payload["scheduleRecordKey"] == .string(key), xrpc.currentViewerDID == viewer else {
            throw SocialWireError.badResponse("Couldn’t verify the scheduling claim. Refresh the draft.")
        }
        let record: [String: JSONValue] = [
            "$type": .string("at.skej.schedule"), "title": .string(current.title),
            "scheduledAt": .string(scheduled), "timezonePolicy": .string("absolute_utc"),
            "userTimezone": .string(TimeZone.current.identifier), "createdAt": .string(now), "updatedAt": .string(now),
            "status": .string("scheduled"), "recordType": .string("site.standard.document"),
            "publishRkey": .string(key), "shadowRecord": .object(document), "posts": .array([]),
            "retry": .object(["attemptCount": .number(0), "maxAttempts": .number(8)])
        ]
        let result = try await client.createArticleSchedule(record)
        guard result.isArticle, result.status == .scheduled, result.date == date,
              result.record["publishRkey"] == .string(key), result.record["shadowRecord"] == .object(document)
        else { throw SkejSchedulingError.invalidResponse }
        try await writer.completeSchedule(claimed, uri: result.scheduleUri, mutation: UUID().uuidString.lowercased(),
                                          timestamp: SkejScheduleTime.string(.now))
    }
}
