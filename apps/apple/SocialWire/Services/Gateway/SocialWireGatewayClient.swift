import Foundation
import ReadStateCore

/// Authenticated calls to **`SocialWireAPIEnvironment.baseURL`** (DPoP + access JWT), mirroring PDS **`XRPCClient`** semantics.
@MainActor
final class SocialWireGatewayClient {
    private struct EmptyXRPCInput: Encodable {}

    private struct CircleHiddenItemInput: Encodable {
        let storyId: String
        let hidden: Bool
    }

    private let spaceXRPC: XRPCClient
    private let auth: ATProtoOAuthService
    private let baseURL: URL
    private let urlSession: URLSession
    private let transport: (@Sendable (URLRequest) async throws -> (Data, URLResponse))?

    init(
        auth: ATProtoOAuthService,
        baseURL: URL = SocialWireAPIEnvironment.baseURL,
        urlSession: URLSession = .shared,
        transport: (@Sendable (URLRequest) async throws -> (Data, URLResponse))? = nil,
        xrpc: XRPCClient? = nil
    ) {
        self.auth = auth
        self.spaceXRPC = xrpc ?? XRPCClient(auth: auth, resolver: ATProtoResolver(), transport: transport)
        self.baseURL = baseURL
        self.urlSession = urlSession
        self.transport = transport
    }

    func marketChart(ticker: String, range: String, expectedViewer: String) async throws -> MarketChart? {
        let result = try await authorizedRequest(
            method: "GET", path: "/xrpc/app.thesocialwire.market.getChart",
            query: ["ticker": ticker, "range": range], body: nil, contentType: nil,
            expectedViewer: expectedViewer
        )
        if result.statusCode == 404 { return nil }
        guard (200..<300).contains(result.statusCode) else {
            throw SocialWireError.badResponse("Market chart could not be loaded.")
        }
        return try JSONDecoder().decode(MarketChart.self, from: result.body)
    }

    func analyticsSummary(days: Int, refresh: Bool = false, expectedViewer: String) async throws -> CreatorAnalyticsSummary {
        try await analyticsResponse(path: refresh ? "/v1/analytics/refresh" : "/v1/analytics/summary",
                                    query: ["days": String(days), "limit": "50"],
                                    method: refresh ? "POST" : "GET", expectedViewer: expectedViewer)
    }

    func blueskyAnalytics(days: Int, expectedViewer: String) async throws -> BlueskyAnalyticsSummary {
        try await analyticsResponse(path: "/v1/analytics/bluesky", query: ["days": String(days)], expectedViewer: expectedViewer)
    }

    func publicationAnalytics(expectedViewer: String) async throws -> PublicationAnalyticsSummary {
        try await analyticsResponse(path: "/v1/analytics/publications", query: [:], expectedViewer: expectedViewer)
    }

    private func analyticsResponse<Response: Decodable>(path: String, query: [String: String],
                                                        method: String = "GET", expectedViewer: String) async throws -> Response {
        let result = try await authorizedRequest(method: method, path: path, query: query,
                                                 body: nil, contentType: nil, expectedViewer: expectedViewer)
        guard (200..<300).contains(result.statusCode) else {
            throw SocialWireError.badResponse([401, 403].contains(result.statusCode)
                ? "Sign In Again To Access Analytics."
                : "Analytics Could Not Be Loaded. Please Try Again.")
        }
        return try JSONDecoder().decode(Response.self, from: result.body)
    }

    nonisolated static func preferencesSyncRequest(
        ifNoneMatch: String?,
        forceRefresh: Bool
    ) -> (query: [String: String], ifNoneMatch: String?) {
        // A post-write read must reach the PDS and replace the shared gateway snapshot.
        (forceRefresh ? ["fresh": "true"] : [:], forceRefresh ? nil : ifNoneMatch)
    }

    func fetchSyncPreferences(
        ifNoneMatch: String?,
        forceRefresh: Bool = false
    ) async throws -> GatewayHTTPResult {
        let client = try await spaceXRPC.personalSpaceClient()
        let personal = try await client.getMigratedRecord(collection: PDSRecordService.preferences, rkey: PDSRecordService.preferencesRKey)
        if personal.supported {
            let cid = personal.record?.cid
            let cleanupPending = !client.pendingCleanupCollections.isEmpty
            let privateETag = cid.map { "space:" + $0 + (cleanupPending ? ":cleanup-pending" : "") }
            guard let space = try await client.ensure() else {
                throw SocialWireError.badResponse("Personal Space Became Unavailable.")
            }
            let recordURI = "\(space)/\(client.did)/\(PDSRecordService.preferences)/\(PDSRecordService.preferencesRKey)"
            if !forceRefresh, let privateETag, ifNoneMatch == privateETag || ifNoneMatch == "\"\(privateETag)\"" {
                return GatewayHTTPResult(statusCode: 304, etagHeader: privateETag, requestIdHeader: nil, body: Data())
            }
            let body: [String: JSONValue] = [
                "cid": cid.map(JSONValue.string) ?? .null,
                "record": personal.record?.value ?? .null,
                "space": .string(space), "uri": .string(recordURI),
                "cleanupPending": .bool(!client.pendingCleanupCollections.isEmpty),
            ]
            return GatewayHTTPResult(statusCode: 200, etagHeader: privateETag, requestIdHeader: nil,
                                     body: try JSONEncoder().encode(body))
        }
        let request = Self.preferencesSyncRequest(ifNoneMatch: ifNoneMatch, forceRefresh: forceRefresh)
        return try await authorizedGET(
            path: SocialWireXRPCMethod.getPreferences,
            query: request.query,
            ifNoneMatch: request.ifNoneMatch
        )
    }

    func fetchSembleCollections(limit: Int = 100, cursor: String? = nil) async throws -> SembleCollectionPage {
        var query = ["limit": String(limit)]
        if let cursor, !cursor.isEmpty { query["cursor"] = cursor }
        let result = try await authorizedGET(
            path: "/v1/semble/collections",
            query: query,
            ifNoneMatch: nil
        )
        guard (200 ..< 300).contains(result.statusCode) else {
            throw SocialWireError.badResponse("Semble collections failed (\(result.statusCode)).")
        }
        return try JSONDecoder().decode(SembleCollectionPage.self, from: result.body)
    }

    func fetchSembleCollection(
        collectionURI: String,
        limit: Int = 100,
        cursor: String? = nil
    ) async throws -> SembleCollectionItemsPage {
        var query = ["collectionUri": collectionURI, "limit": String(limit)]
        if let cursor, !cursor.isEmpty { query["cursor"] = cursor }
        let result = try await authorizedGET(
            path: "/v1/semble/collection",
            query: query,
            ifNoneMatch: nil
        )
        if result.statusCode == 404 {
            throw SocialWireError.sembleCollectionUnavailable(
                "The selected Semble collection no longer exists."
            )
        }
        if result.statusCode == 403 {
            throw SocialWireError.sembleCollectionUnavailable(
                "You no longer own the selected Semble collection."
            )
        }
        guard (200 ..< 300).contains(result.statusCode) else {
            throw SocialWireError.badResponse("Semble collection failed (\(result.statusCode)).")
        }
        return try JSONDecoder().decode(SembleCollectionItemsPage.self, from: result.body)
    }

    func fetchSembleConnections(
        url: String,
        limit: Int = 100,
        cursor: String? = nil
    ) async throws -> SembleConnectionsPage {
        var query = ["url": url, "limit": String(limit)]
        if let cursor, !cursor.isEmpty { query["cursor"] = cursor }
        let result = try await authorizedGET(
            path: "/v1/semble/connections",
            query: query,
            ifNoneMatch: nil
        )
        guard (200 ..< 300).contains(result.statusCode) else {
            throw SocialWireError.badResponse("Semble connections failed (\(result.statusCode)).")
        }
        return try JSONDecoder().decode(SembleConnectionsPage.self, from: result.body)
    }

    func fetchCachedPdsRecord(collection: String, rkey: String, ifNoneMatch: String?) async throws -> GatewayHTTPResult {
        try await authorizedGET(
            path: "/v1/pds/cache/record",
            query: ["collection": collection, "rkey": rkey],
            ifNoneMatch: ifNoneMatch
        )
    }

    func fetchPublicationSidebar(
        phase: PublicationSidebarPhase = .full
    ) async throws -> PublicationSidebarResponseDTO {
        var query: [String: String] = [:]
        if phase != .full {
            query["phase"] = phase.rawValue
        }
        let result = try await authorizedGET(
            path: SocialWireXRPCMethod.getSidebar,
            query: query,
            ifNoneMatch: nil
        )
        guard (200 ..< 300).contains(result.statusCode) else {
            throw SocialWireError.badResponse("Publication sidebar failed (\(result.statusCode)).")
        }
        return try PublicationProjectionJSON.decoder.decode(
            PublicationSidebarResponseDTO.self,
            from: result.body
        )
    }

    func refreshPublicationSidebar() async throws -> PublicationSidebarResponseDTO {
        let payload = try JSONEncoder().encode(EmptyXRPCInput())
        let result = try await authorizedRequest(
            method: "POST",
            path: SocialWireXRPCMethod.refreshSidebar,
            query: [:],
            body: payload,
            contentType: "application/json"
        )
        guard (200 ..< 300).contains(result.statusCode) else {
            throw SocialWireError.badResponse("Publication refresh failed (\(result.statusCode)).")
        }
        return try PublicationProjectionJSON.decoder.decode(
            PublicationSidebarResponseDTO.self,
            from: result.body
        )
    }

    func resolveAddPublication(input: String) async throws -> ResolveAddPublicationResponseDTO {
        let payload = try JSONEncoder().encode(ResolveAddPublicationRequestBody(input: input))
        let result = try await authorizedRequest(
            method: "POST",
            path: SocialWireXRPCMethod.resolvePublication,
            query: [:],
            body: payload,
            contentType: "application/json"
        )
        guard (200 ..< 300).contains(result.statusCode) else {
            throw SocialWireError.badResponse("Publication resolve failed (\(result.statusCode)).")
        }
        return try JSONDecoder().decode(ResolveAddPublicationResponseDTO.self, from: result.body)
    }

    func fetchAppViewEntries(
        scope: PublicationAppViewScopeDTO,
        filter: ReaderFilter,
        cursor: String?,
        limit: Int = 50,
        maxEntries: Int? = nil
    ) async throws -> AppViewEntryListResponse {
        var query: [String: String] = [
            "authorDid": scope.authorDid,
            "filter": filter == .unread ? "unread" : "all",
            "limit": String(limit),
        ]
        if let maxEntries {
            query["maxEntries"] = String(maxEntries)
        } else if let cursor, !cursor.isEmpty {
            query["cursor"] = cursor
        }
        if let publicationAtUri = scope.publicationAtUri, !publicationAtUri.isEmpty {
            query["publicationAtUri"] = publicationAtUri
        }
        if !scope.publicationScopeAtUris.isEmpty {
            query["publicationScopeAtUris"] = scope.publicationScopeAtUris.joined(separator: ",")
        }
        if !scope.publicationSiteUrls.isEmpty {
            query["publicationSiteUrls"] = scope.publicationSiteUrls.joined(separator: ",")
        }

        let result = try await authorizedFeedGET(path: SocialWireXRPCMethod.listEntries, query: query)
        if result.statusCode == 404 {
            throw SocialWireError.appViewUnavailable
        }
        guard (200 ..< 300).contains(result.statusCode) else {
            throw appViewFeedError(result, fallback: "AppView entries failed")
        }
        return try JSONDecoder().decode(AppViewEntryListResponse.self, from: result.body)
    }

    func fetchAggregateAppViewFeed(
        kind: String,
        id: String? = nil,
        filter: ReaderFilter,
        cursor: String?,
        limit: Int = 50
    ) async throws -> AppViewEntryListResponse {
        var query: [String: String] = [
            "kind": kind,
            "filter": filter == .unread ? "unread" : "all",
            "limit": String(limit),
        ]
        if let id, !id.isEmpty { query["id"] = id }
        if let cursor, !cursor.isEmpty { query["cursor"] = cursor }
        let result = try await authorizedFeedGET(
            path: SocialWireXRPCMethod.getFeed,
            query: query
        )
        guard (200 ..< 300).contains(result.statusCode) else {
            throw appViewFeedError(result, fallback: "Aggregate AppView feed failed")
        }
        return try JSONDecoder().decode(AppViewEntryListResponse.self, from: result.body)
    }

    func fetchAppViewEntryDetail(entryId: String) async throws -> EntryDetail? {
        let result = try await authorizedGET(
            path: SocialWireXRPCMethod.getEntry,
            query: ["entryId": entryId],
            ifNoneMatch: nil
        )
        if result.statusCode == 404 {
            return nil
        }
        guard (200 ..< 300).contains(result.statusCode) else {
            throw SocialWireError.badResponse("AppView entry detail failed (\(result.statusCode)).")
        }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let dto = try decoder.decode(AppViewEntryDetailDTO.self, from: result.body)
        return dto.toEntryDetail()
    }

    func fetchAppViewUnreadCounts(publicationIds: [String]) async throws -> AppViewUnreadCountsResponse {
        guard !publicationIds.isEmpty else {
            return AppViewUnreadCountsResponse(
                counts: [:],
                generation: nil,
                accuracy: nil,
                countedAt: nil
            )
        }
        let result = try await authorizedGET(
            path: SocialWireXRPCMethod.getUnreadCounts,
            query: [:],
            repeatedQuery: ["publicationIds": publicationIds],
            ifNoneMatch: nil
        )
        guard (200 ..< 300).contains(result.statusCode) else {
            throw SocialWireError.badResponse("AppView unread counts failed (\(result.statusCode)).")
        }
        return try JSONDecoder().decode(AppViewUnreadCountsResponse.self, from: result.body)
    }

    func upsertReadMark(subjectUri: String, readAt: Date, expectedViewer: String? = nil) async throws {
        let payload = try JSONEncoder().encode(
            AppViewReadMarkBody(subjectUri: subjectUri, readAt: DateFormatters.string(from: readAt))
        )
        let result = try await authorizedRequest(
            method: "POST",
            path: SocialWireXRPCMethod.putReadMark,
            query: [:],
            body: payload,
            contentType: "application/json", expectedViewer: expectedViewer
        )
        guard (200 ..< 300).contains(result.statusCode) else {
            throw SocialWireError.badResponse("AppView read-mark upsert failed (\(result.statusCode)).")
        }
    }

    func pdsReadStateRequest<T: Decodable>(_ method: String, body: Data? = nil, expectedViewer: String? = nil) async throws -> T {
        let methods = ["getReadStateStatus": SocialWireXRPCMethod.getReadStateStatus,
                       "exportReadState": SocialWireXRPCMethod.exportReadState,
                       "prepareReadState": SocialWireXRPCMethod.prepareReadState,
                       "confirmReadState": SocialWireXRPCMethod.confirmReadState,
                       "beginSpaceReadState": SocialWireXRPCMethod.beginSpaceReadState,
                       "confirmSpaceReadState": SocialWireXRPCMethod.confirmSpaceReadState]
        guard let path = methods[method] else { throw SocialWireError.unsupported }
        let result = try await authorizedRequest(method: body == nil ? "GET" : "POST",
            path: path, query: [:], body: body,
            contentType: body == nil ? nil : "application/json", expectedViewer: expectedViewer)
        try ReadStateHTTPFailure.checkGatewayCode(result.body, statusCode: result.statusCode)
        if result.statusCode == 404 { throw SocialWireError.appViewUnavailable }
        if result.statusCode == 409 { throw ReadStateSyncFailure.conflict }
        if [401, 403].contains(result.statusCode) { throw ReadStateSyncFailure.reauthorizationRequired }
        guard (200..<300).contains(result.statusCode) else {
            throw SocialWireError.badResponse("Read history sync failed (\(result.statusCode)). Pending changes remain on this device.")
        }
        return try JSONDecoder().decode(T.self, from: result.body)
    }

    /// Skej scheduling methods (`at.skej.*`) proxied by the Gateway. Callers interpret the
    /// status and body because Skej reports "connect this account" as a structured error.
    func schedulingRequest(method: String, query: [String: String] = [:], body: Data? = nil,
                           expectedViewer: String?) async throws -> GatewayHTTPResult {
        guard method.hasPrefix("at.skej.") else { throw SocialWireError.unsupported }
        return try await authorizedRequest(method: body == nil ? "GET" : "POST", path: "/xrpc/\(method)",
                                           query: query, body: body,
                                           contentType: body == nil ? nil : "application/json",
                                           expectedViewer: expectedViewer)
    }

    func draftMigrationRequest(_ method: String, query: [String: String] = [:], body: Data? = nil, viewer: String) async throws -> Data {
        let response = try await authorizedRequest(method: body == nil ? "GET" : "POST", path: "/xrpc/\(method)",
            query: query, body: body, contentType: body == nil ? nil : "application/json", expectedViewer: viewer)
        guard (200..<300).contains(response.statusCode) else {
            throw SocialWireError.badResponse("Could Not Read Private Drafts (HTTP \(response.statusCode)). Retry Migration.")
        }
        return response.body
    }

    func deleteReadMark(subjectUri: String, expectedViewer: String? = nil) async throws {
        let payload = try JSONEncoder().encode(AppViewReadMarkDeleteBody(subjectUri: subjectUri))
        let result = try await authorizedRequest(
            method: "POST",
            path: SocialWireXRPCMethod.deleteReadMark,
            query: [:],
            body: payload,
            contentType: "application/json", expectedViewer: expectedViewer
        )
        guard (200 ..< 300).contains(result.statusCode) else {
            throw SocialWireError.badResponse("AppView read-mark delete failed (\(result.statusCode)).")
        }
    }

    func fetchReadAgeOptions(
        scope: GatewayMarkAllReadScopeDTO,
        timeZone: TimeZone = .current,
        onOptions: @escaping @MainActor ([FeedReadAgeOption]) -> Void = { _ in }
    ) async throws -> FeedReadAgeResponse {
        var query = ["timeZone": timeZone.identifier]
        switch scope {
        case .subscribed: query["kind"] = "subscribed"
        case .following: query["kind"] = "following"
        case .publication(let id):
            query["kind"] = "publication"
            query["publicationId"] = id
        case .folder(let id):
            query["kind"] = "folder"
            query["folderRkey"] = id
        }
        guard var components = URLComponents(
            url: baseURL.appending(path: SocialWireXRPCMethod.getReadAgeOptions),
            resolvingAgainstBaseURL: false
        ) else { throw SocialWireError.invalidURL }
        components.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) }
        guard let url = components.url else { throw SocialWireError.invalidURL }
        let session = try await auth.validSession()

        let (bytes, http) = try await authorizedStream(url: url, session: session)
        guard (200 ..< 300).contains(http.statusCode) else {
            bytes.task.cancel()
            throw SocialWireError.badResponse("Age-based read options are unavailable. Please try again.")
        }

        let streamBytes = bytes
        let isStream = http.value(forHTTPHeaderField: "Content-Type")?
            .lowercased().contains("application/x-ndjson") == true
        return try await withTaskCancellationHandler {
            defer { streamBytes.task.cancel() }
            if !isStream {
                var data = Data()
                for try await byte in streamBytes {
                    try Task.checkCancellation()
                    data.append(byte)
                }
                let result = try JSONDecoder().decode(FeedReadAgeResponse.self, from: data)
                onOptions(result.options)
                return result
            }

            return try await FeedReadAgeStreamEvent.consume(streamBytes.lines, onOptions: onOptions)
        } onCancel: {
            streamBytes.task.cancel()
        }
    }

    func markReadBefore(scope: GatewayMarkAllReadScopeDTO, before: String, expectedViewer: String? = nil) async throws -> MarkReadBeforeResponse {
        let payload = try JSONEncoder().encode(GatewayMarkReadBeforeBody(scope: scope, before: before))
        let result = try await authorizedRequest(
            method: "POST",
            path: SocialWireXRPCMethod.markReadBefore,
            query: [:],
            body: payload,
            contentType: "application/json", expectedViewer: expectedViewer
        )
        guard (200 ..< 300).contains(result.statusCode) else {
            throw SocialWireError.badResponse("Couldn't mark older stories as read. Please try again.")
        }
        return try JSONDecoder().decode(MarkReadBeforeResponse.self, from: result.body)
    }

    func markAllRead(scope: GatewayMarkAllReadScopeDTO, expectedViewer: String? = nil) async throws -> GatewayMarkAllReadResponseDTO {
        let payload = try JSONEncoder().encode(GatewayMarkAllReadBody(scope: scope))
        let result = try await authorizedRequest(
            method: "POST",
            path: SocialWireXRPCMethod.markAllRead,
            query: [:],
            body: payload,
            contentType: "application/json", expectedViewer: expectedViewer
        )
        if result.statusCode == 404 {
            throw SocialWireError.appViewUnavailable
        }
        guard (200 ..< 300).contains(result.statusCode) else {
            throw SocialWireError.badResponse("Mark all read failed (\(result.statusCode)).")
        }
        return try JSONDecoder().decode(GatewayMarkAllReadResponseDTO.self, from: result.body)
    }

    func enrollAuthors(dids: [String], feedUrls: [String] = []) async throws -> Int {
        let payload = try JSONEncoder().encode(AppViewEnrollBody(authorDids: dids, feedUrls: feedUrls))
        let result = try await authorizedRequest(
            method: "POST",
            path: SocialWireXRPCMethod.enrollSources,
            query: [:],
            body: payload,
            contentType: "application/json"
        )
        if result.statusCode == 404 {
            throw SocialWireError.appViewUnavailable
        }
        guard (200 ..< 300).contains(result.statusCode) else {
            throw SocialWireError.badResponse("AppView enroll failed (\(result.statusCode)).")
        }
        let decoded = try JSONDecoder().decode(AppViewEnrollResponse.self, from: result.body)
        return decoded.indexed
    }

    func purgeAppViewPrivacyData(expectedViewer: String? = nil) async throws {
        let payload = try JSONEncoder().encode(EmptyXRPCInput())
        let result = try await authorizedRequest(
            method: "POST",
            path: SocialWireXRPCMethod.purgeViewerData,
            query: [:],
            body: payload,
            contentType: "application/json", expectedViewer: expectedViewer
        )
        guard (200 ..< 300).contains(result.statusCode) else {
            throw SocialWireError.badResponse("AppView purge failed (\(result.statusCode)).")
        }
    }

    func consumeBootstrapStream(
        onEvent: @escaping @Sendable (BootstrapStreamEventDTO) async -> Void
    ) async throws {
        guard let url = URL(
            string: "/v1/appview/bootstrap-stream?includeLists=true",
            relativeTo: baseURL
        )?.absoluteURL else {
            throw SocialWireError.invalidURL
        }

        let session = try await auth.validSession()

        let (bytes, http) = try await authorizedStream(url: url, session: session)

        guard (200 ..< 300).contains(http.statusCode) else {
            throw SocialWireError.badResponse("Bootstrap stream failed (\(http.statusCode)).")
        }

        for try await line in bytes.lines {
            try await Self.consumeBootstrapLine(line, onEvent: onEvent)
        }
    }

    /// Explicit refresh of one feed; `onEvent` sees each publication as the server finishes it.
    func refreshFeed(
        kind: String,
        id: String? = nil,
        onEvent: (FeedRefreshStreamEvent) async -> Void
    ) async throws {
        let url = baseURL.appending(path: SocialWireXRPCMethod.refreshFeed)
        let payload = try JSONEncoder().encode(AppViewRefreshFeedBody(kind: kind, id: id))
        let session = try await auth.validSession()
        let (bytes, http) = try await authorizedStream(url: url, session: session, method: "POST", body: payload)
        guard (200 ..< 300).contains(http.statusCode) else {
            bytes.task.cancel()
            if http.statusCode == 404 { throw SocialWireError.appViewUnavailable }
            throw SocialWireError.badResponse("Refresh failed (\(http.statusCode)).")
        }
        try await withTaskCancellationHandler {
            defer { bytes.task.cancel() }
            try await FeedRefreshStreamEvent.consume(bytes.lines, onEvent: onEvent)
        } onCancel: {
            bytes.task.cancel()
        }
    }

    private func authorizedStream(
        url: URL,
        session: AuthSession,
        method: String = "GET",
        body: Data? = nil
    ) async throws -> (URLSession.AsyncBytes, HTTPURLResponse) {
        let spaceDelegation = try await configurationDelegation(path: url.path)
        let skyreaderDelegation = try await skyreaderDelegation(path: url.path, viewer: session.did)
        return try await auth.dpop.withNonceSequence(for: session.pdsURL, exclusive: false) { [self] in
            for attempt in 0 ..< 2 {
                try Task.checkCancellation()
                guard auth.session?.did == session.did, auth.session?.accessToken == session.accessToken else {
                    throw ReadStateSyncFailure.accountChanged
                }
                var request = URLRequest(url: url)
                request.httpMethod = method
                request.setValue("application/x-ndjson", forHTTPHeaderField: "Accept")
                if let spaceDelegation { request.setValue(spaceDelegation, forHTTPHeaderField: "X-ATProto-Space-Delegation") }
                if let skyreaderDelegation { request.setValue(skyreaderDelegation, forHTTPHeaderField: "X-ATProto-Skyreader-Space-Delegation") }
                if let body {
                    request.httpBody = body
                    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
                }
                try await authorize(&request, session: session)
                let (bytes, raw) = try await urlSession.bytes(for: request)
                guard let response = raw as? HTTPURLResponse else {
                    bytes.task.cancel()
                    throw SocialWireError.badResponse("Missing gateway response.")
                }
                await captureNonces(from: response, session: session)
                if attempt == 0, shouldRetryNonceChallenge(response) {
                    bytes.task.cancel()
                    continue
                }
                return (bytes, response)
            }
            throw SocialWireError.badResponse("Gateway stream exhausted nonce recovery.")
        }
    }

    private static func consumeBootstrapLine(
        _ rawLine: String,
        onEvent: @escaping @Sendable (BootstrapStreamEventDTO) async -> Void
    ) async throws {
        let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !line.isEmpty else { return }
        let event = try BootstrapStreamNDJSON.decoder.decode(
            BootstrapStreamEventDTO.self,
            from: Data(line.utf8)
        )
        await onEvent(event)
    }

    // MARK: - Private

    private func authorizedGET(
        path: String,
        query: [String: String],
        repeatedQuery: [String: [String]] = [:],
        ifNoneMatch: String?
    ) async throws -> GatewayHTTPResult {
        try await authorizedRequest(
            method: "GET",
            path: path,
            query: query,
            repeatedQuery: repeatedQuery,
            body: nil,
            contentType: nil,
            ifNoneMatch: ifNoneMatch
        )
    }

    private func authorizedFeedGET(
        path: String,
        query: [String: String],
        expectedViewer: String? = nil
    ) async throws -> GatewayHTTPResult {
        let first = try await authorizedRequest(
            method: "GET", path: path, query: query, body: nil, contentType: nil,
            expectedViewer: expectedViewer
        )
        let retryable = !(200 ..< 300).contains(first.statusCode)
            && (try? JSONDecoder().decode(AppViewErrorEnvelopeDTO.self, from: first.body))?.retryable == true
        guard retryable else { return first }
        return try await authorizedRequest(
            method: "GET", path: path, query: query, body: nil, contentType: nil,
            expectedViewer: expectedViewer
        )
    }

    nonisolated static func requiresUpstreamProofs(_ response: GatewayHTTPResult) -> Bool {
        struct Challenge: Decodable { let error: String }
        return response.statusCode == 428
            && (try? JSONDecoder().decode(Challenge.self, from: response.body))?.error == "UpstreamProofRequired"
    }

    private func appViewFeedError(
        _ result: GatewayHTTPResult,
        fallback: String
    ) -> SocialWireError {
        if SocialWireError.isExpiredFeedCursor(statusCode: result.statusCode, body: result.body) {
            return .cursorExpired
        }
        if let envelope = try? JSONDecoder().decode(AppViewErrorEnvelopeDTO.self, from: result.body) {
            return .badResponse(
                "\(envelope.message) Request ID: \(envelope.requestId)"
            )
        }
        let requestId = result.requestIdHeader.map { " Request ID: \($0)" } ?? ""
        return .badResponse("\(fallback) (\(result.statusCode)).\(requestId)")
    }

    func standardSiteArticleEmbed(url: URL, expectedViewer: String) async throws -> StandardSiteSocialEmbed? {
        let response = try await authorizedRequest(method: "GET",
            path: SocialWireXRPCMethod.getArticleEmbed,
            query: ["url": url.absoluteString], body: nil, contentType: nil, expectedViewer: expectedViewer)
        if response.statusCode == 404 { return nil }
        guard response.statusCode == 200 else {
            throw SocialWireError.badResponse("Article preview could not load (\(response.statusCode)).")
        }
        let metadata = try JSONDecoder().decode(StandardSiteSocialEmbed.self, from: response.body)
        guard metadata.isValid else { throw SocialWireError.invalidURL }
        return metadata
    }

    /// Composer link-card metadata; nil when the page has none or the URL is not public HTTPS.
    func composerLinkPreview(url: URL, expectedViewer: String) async throws -> ComposerLinkPreviewMetadata? {
        let response = try await authorizedRequest(method: "GET",
            path: SocialWireXRPCMethod.getLinkPreview,
            query: ["url": url.absoluteString], body: nil, contentType: nil, expectedViewer: expectedViewer)
        if response.statusCode == 404 || response.statusCode == 400 { return nil }
        guard response.statusCode == 200 else {
            throw SocialWireError.badResponse("Link preview could not load (\(response.statusCode)).")
        }
        return try JSONDecoder().decode(ComposerLinkPreviewMetadata.self, from: response.body)
    }

    /// Resolves a validated DASL Web Tile (`ing.dasl.masl`) manifest via AppView XRPC.
    func webTile(reference: WebTileReference, expectedViewer: String) async throws -> WebTileSocialMetadata? {
        var query = ["uri": reference.uri]
        if let cid = reference.cid, !cid.isEmpty {
            query["cid"] = cid
        }
        let response = try await authorizedRequest(
            method: "GET",
            path: SocialWireXRPCMethod.getTile,
            query: query,
            body: nil,
            contentType: nil,
            expectedViewer: expectedViewer
        )
        if response.statusCode == 404 || response.statusCode == 422 { return nil }
        guard response.statusCode == 200 else {
            throw SocialWireError.badResponse("Web Tile could not load (\(response.statusCode)).")
        }
        let metadata = try JSONDecoder().decode(WebTileSocialMetadata.self, from: response.body)
        guard metadata.isValid else { throw SocialWireError.invalidURL }
        return metadata
    }

    /// Fetches a CID-verified DASL Web Tile resource blob via AppView XRPC.
    func webTileResource(did: String, cid: String, expectedViewer: String) async throws -> Data {
        let response = try await authorizedRequest(
            method: "GET",
            path: SocialWireXRPCMethod.getTileResource,
            query: ["did": did, "cid": cid],
            body: nil,
            contentType: nil,
            expectedViewer: expectedViewer
        )
        guard response.statusCode == 200 else {
            throw SocialWireError.badResponse("Web Tile resource could not load (\(response.statusCode)).")
        }
        return response.body
    }

    /// Lists or searches public DASL Web Tiles from the Atmosphere index via AppView XRPC.
    func listWebTiles(
        query: String? = nil,
        category: String? = nil,
        cursor: String? = nil,
        limit: Int = 24,
        expectedViewer: String
    ) async throws -> WebTileDirectoryPage {
        var params: [String: String] = ["limit": String(limit)]
        if let query = query?.trimmingCharacters(in: .whitespacesAndNewlines), !query.isEmpty {
            params["q"] = query
        }
        if let category = category?.trimmingCharacters(in: .whitespacesAndNewlines), !category.isEmpty {
            params["category"] = category
        }
        if let cursor = cursor?.trimmingCharacters(in: .whitespacesAndNewlines), !cursor.isEmpty {
            params["cursor"] = cursor
        }
        let response = try await authorizedRequest(
            method: "GET",
            path: SocialWireXRPCMethod.listTiles,
            query: params,
            body: nil,
            contentType: nil,
            expectedViewer: expectedViewer
        )
        guard response.statusCode == 200 else {
            throw SocialWireError.badResponse("Minis directory could not load (\(response.statusCode)).")
        }
        return try JSONDecoder().decode(WebTileDirectoryPage.self, from: response.body)
    }

    private struct ListsErrorEnvelope: Decodable { let message: String? }

    func standardReaderListsRequest<Value: Decodable>(method: String = "GET", path: String,
        query: [String: String] = [:], body: Data? = nil, expectedViewer: String) async throws -> Value {
        let response = try await authorizedRequest(method: method, path: path, query: query,
            body: body, contentType: body == nil ? nil : "application/json", expectedViewer: expectedViewer)
        guard (200..<300).contains(response.statusCode) else {
            let detail = try? JSONDecoder().decode(ListsErrorEnvelope.self, from: response.body).message
            throw SocialWireError.badResponse(detail ?? "Lists could not load (\(response.statusCode)).")
        }
        return try JSONDecoder().decode(Value.self, from: response.body)
    }

    /// Podcast catalog XRPC calls. Returns the raw status and body so callers can map XRPC error names.
    func podcastRequest(method: String = "GET", nsid: String, query: [String: String] = [:],
                        repeatedQuery: [String: [String]] = [:], body: Data? = nil, expectedViewer: String) async throws -> GatewayHTTPResult {
        try await authorizedRequest(method: method, path: "/xrpc/app.thesocialwire.podcast." + nsid, query: query,
            repeatedQuery: repeatedQuery, body: body, contentType: body == nil ? nil : "application/json", expectedViewer: expectedViewer)
    }

    nonisolated static func needsConfigurationDelegation(path: String) -> Bool {
        let recovery = [SocialWireXRPCMethod.getReadStateStatus, SocialWireXRPCMethod.exportReadState,
                        SocialWireXRPCMethod.confirmReadState, SocialWireXRPCMethod.beginSpaceReadState,
                        SocialWireXRPCMethod.confirmSpaceReadState]
        guard !recovery.contains(path) else { return false }
        return path.hasPrefix("/v1/appview/") || path.hasPrefix("/v1/publications/")
            || path == "/v1/lists" || path.hasPrefix("/v1/lists/")
            || path.hasPrefix("/xrpc/app.thesocialwire.appview.")
            || path.hasPrefix("/xrpc/app.thesocialwire.publication.")
    }

    nonisolated static func needsSkyreaderDelegation(path: String) -> Bool {
        [SocialWireXRPCMethod.getSidebar, SocialWireXRPCMethod.refreshSidebar, SocialWireXRPCMethod.getFeed,
         SocialWireXRPCMethod.refreshFeed, SocialWireXRPCMethod.listEntries, SocialWireXRPCMethod.getUnreadCounts,
         SocialWireXRPCMethod.getEntry, SocialWireXRPCMethod.markAllRead, SocialWireXRPCMethod.getReadAgeOptions,
         SocialWireXRPCMethod.markReadBefore, "/v1/appview/bootstrap-stream"].contains(path)
    }

    private func skyreaderDelegation(path: String, viewer: String) async throws -> String? {
        guard Self.needsSkyreaderDelegation(path: path), let session = auth.session, session.did == viewer,
              SkyreaderSubscriptions.grants(session.scope, action: "read", did: viewer) else { return nil }
        let subscriptions = try await spaceXRPC.skyreaderSubscriptions()
        guard subscriptions.client.did == viewer else { throw ReadStateSyncFailure.accountChanged }
        let result: [String: JSONValue]
        do {
            guard try await subscriptions.open() else { return nil }
            result = try await subscriptions.client.call("com.atproto.space.getDelegationToken", query: ["space": subscriptions.space])
        } catch let error as PersonalSpaceRequestError where Self.missingReaderDelegation(error) {
            return nil
        }
        guard let token = result["token"]?.string, !token.isEmpty, token.utf8.count <= 32_768 else {
            throw SocialWireError.badResponse("Invalid Skyreader feed list delegation.")
        }
        return token
    }

    nonisolated static func missingReaderDelegation(_ error: PersonalSpaceRequestError) -> Bool {
        [401, 403].contains(error.status) || error.isMissing(["SpaceNotFound", "SpaceDeleted", "RepoNotFound", "NotAuthorized", "InsufficientScope"])
    }

    private func configurationDelegation(path: String) async throws -> String? {
        guard Self.needsConfigurationDelegation(path: path) else { return nil }
        let client = try await spaceXRPC.personalSpaceClient()
        if [SocialWireXRPCMethod.getFeed, SocialWireXRPCMethod.getEntry, SocialWireXRPCMethod.listEntries,
            SocialWireXRPCMethod.getUnreadCounts, SocialWireXRPCMethod.refreshFeed].contains(path) {
            guard SkyreaderSubscriptions.grants(auth.session?.scope, action: "read", did: client.did, spaceType: PersonalSpaceClient.spaceType) else { return nil }
            do { return try await client.existingDelegationToken() }
            catch let error as PersonalSpaceRequestError where Self.missingReaderDelegation(error) { return nil }
        }
        guard try await client.ensure() != nil else { return nil }
        for collection in XRPCClient.privateConfigurationCollections.sorted() {
            _ = try await client.migrateCollection(collection: collection)
        }
        return try await client.delegationToken()
    }

    private func authorizedRequest(
        method: String,
        path: String,
        query: [String: String],
        repeatedQuery: [String: [String]] = [:],
        body: Data?,
        contentType: String?,
        ifNoneMatch: String? = nil,
        expectedViewer: String? = nil
    ) async throws -> GatewayHTTPResult {
        guard var comps = URLComponents(url: baseURL.appending(path: path), resolvingAgainstBaseURL: false) else {
            throw SocialWireError.invalidURL
        }
        if !query.isEmpty || !repeatedQuery.isEmpty {
            comps.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) }
                + repeatedQuery.flatMap { key, values in
                    values.map { URLQueryItem(name: key, value: $0) }
                }
        }
        guard let url = comps.url else {
            throw SocialWireError.invalidURL
        }

        let session = try await auth.validSession()
        let spaceDelegation = try await configurationDelegation(path: path)
        let skyreaderDelegation = try await skyreaderDelegation(path: path, viewer: session.did)
        if let expectedViewer, session.did != expectedViewer { throw ReadStateSyncFailure.accountChanged }
        return try await auth.dpop.withNonceSequence(for: session.pdsURL, exclusive: false, preemptsBackground: method != "GET") { [self] in
            try Task.checkCancellation()

            @MainActor func signedRequest() async throws -> URLRequest {
                try Task.checkCancellation()
                guard auth.session?.did == session.did,
                      auth.session?.accessToken == session.accessToken else {
                    throw ReadStateSyncFailure.accountChanged
                }
                var request = URLRequest(url: url)
                if method == "POST", path == SocialWireXRPCMethod.confirmSpaceReadState {
                    // AppView can spend up to four minutes verifying a large private history.
                    request.timeoutInterval = 255
                }
                request.httpMethod = method
                request.setValue("application/json", forHTTPHeaderField: "Accept")
                if let spaceDelegation { request.setValue(spaceDelegation, forHTTPHeaderField: "X-ATProto-Space-Delegation") }
                if let skyreaderDelegation { request.setValue(skyreaderDelegation, forHTTPHeaderField: "X-ATProto-Skyreader-Space-Delegation") }
                request.httpBody = body
                if let contentType { request.setValue(contentType, forHTTPHeaderField: "Content-Type") }
                if let tag = trimmedEntityTag(ifNoneMatch) { request.setValue(tag, forHTTPHeaderField: "If-None-Match") }
                try await authorize(&request, session: session)
                return request
            }

            var data: Data = Data()
            var response: HTTPURLResponse?
            for nonceAttempt in 0 ..< 2 {
                let (received, raw) = try await send(try await signedRequest())
                guard let http = raw as? HTTPURLResponse else { throw SocialWireError.badResponse("Missing gateway response.") }
                data = received; response = http
                await captureNonces(from: http, session: session)
                if nonceAttempt == 0, shouldRetryNonceChallenge(http) { continue }
                break
            }
            guard let response else { throw SocialWireError.badResponse("Missing gateway response.") }
            return GatewayHTTPResult(statusCode: response.statusCode,
                etagHeader: response.value(forHTTPHeaderField: "ETag"),
                requestIdHeader: response.value(forHTTPHeaderField: "X-Request-ID"), body: data)
        }
    }

    private func send(_ request: URLRequest) async throws -> (Data, URLResponse) {
        if let transport { return try await transport(request) }
        return try await urlSession.data(for: request)
    }

    private func authorize(_ request: inout URLRequest, session: AuthSession) async throws {
        guard let url = request.url else { throw SocialWireError.invalidURL }
        let method = request.httpMethod ?? "GET"

        request.setValue("DPoP \(session.accessToken)", forHTTPHeaderField: "Authorization")
        request.setValue(
            try await auth.dpop.proof(method: method, url: url, accessToken: session.accessToken),
            forHTTPHeaderField: "DPoP"
        )
        let getSessionURL = ATProtoSessionDPoP.getSessionURL(for: session)
        request.setValue(
            try await auth.dpop.proof(
                method: "GET",
                url: getSessionURL,
                accessToken: session.accessToken
            ),
            forHTTPHeaderField: ATProtoSessionDPoP.headerName
        )
    }

    private func captureNonces(from response: HTTPURLResponse, session: AuthSession) async {
        await auth.dpop.updateNonce(from: response)
        await auth.dpop.updateSessionNonce(from: response, session: session)
    }

    private func shouldRetryNonceChallenge(_ response: HTTPURLResponse) -> Bool {
        guard [400, 401].contains(response.statusCode) else { return false }
        return response.value(forHTTPHeaderField: "DPoP-Nonce") != nil
            || ATProtoSessionDPoP.isNonceChallenge(response)
    }

    private func trimmedEntityTag(_ raw: String?) -> String? {
        guard let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
            return nil
        }
        if trimmed.first == "\"" {
            let drop = trimmed.dropFirst().dropLast(trimmed.hasSuffix("\"") ? 1 : 0)
            return drop.isEmpty ? nil : String(drop)
        }
        return trimmed
    }
}
