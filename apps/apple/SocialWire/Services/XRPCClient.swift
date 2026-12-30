import Foundation
import OSLog
import ReadStateCore

@MainActor
final class XRPCClient {
    private static let logger = Logger(subsystem: Bundle.main.bundleIdentifier ?? "TheSocialWire", category: "XRPC")

    private let auth: ATProtoOAuthService
    private let resolver: ATProtoResolver
    private let transport: @Sendable (URLRequest) async throws -> (Data, URLResponse)
    private let spaceTransport: @Sendable (URLRequest) async throws -> (Data, URLResponse)
    static let privateConfigurationCollections: Set<String> = [PDSRecordService.preferences]
    static let historicalPrivateCollections: Set<String> = [
        "app.thesocialwire.folder", "app.thesocialwire.publicationPrefs",
        "site.standard.graph.subscription", "app.skyreader.feed.subscription",
    ]
    private var spaces: PersonalSpaceClient?
    private var spaceIdentity: ReaderSessionIdentity?
    private let jsonDecoder = JSONDecoder()
    private let jsonEncoder = JSONEncoder()
    private struct ReadStateRecordError: Decodable { let error: String }

    init(auth: ATProtoOAuthService, resolver: ATProtoResolver,
         transport: (@Sendable (URLRequest) async throws -> (Data, URLResponse))? = nil) {
        self.auth = auth
        self.resolver = resolver
        self.transport = transport ?? { try await URLSession.shared.data(for: $0) }
        self.spaceTransport = transport ?? { try await PDSNoRedirectSession.session.data(for: $0) }
    }

    func personalSpaceClient() async throws -> PersonalSpaceClient {
        let session = try await auth.validSession()
        let did = session.did
        if let spaces, spaceIdentity?.matches(session: session, loginIdentity: auth.loginIdentity) == true { return spaces }
        let identity = ReaderSessionIdentity(session: session, loginIdentity: auth.loginIdentity)
        let client = PersonalSpaceClient(did: did) { [weak self] method, query, body in
            guard let self else { throw SocialWireError.notAuthenticated }
            guard identity.matches(session: self.auth.session, loginIdentity: self.auth.loginIdentity) else {
                throw ReadStateSyncFailure.accountChanged
            }
            let result = try await self.personalSpaceRequest(method: method, query: query, body: body, expectedViewer: did)
            guard identity.matches(session: self.auth.session, loginIdentity: self.auth.loginIdentity) else {
                throw ReadStateSyncFailure.accountChanged
            }
            return result
        }
        spaces = client
        spaceIdentity = identity
        return client
    }

    func skyreaderSubscriptions() async throws -> SkyreaderSubscriptions {
        let personal = try await personalSpaceClient()
        return SkyreaderSubscriptions(client: personal) { [weak self] action in
            guard let self, let session = self.auth.session, session.did == personal.did else { return false }
            return SkyreaderSubscriptions.grants(session.scope, action: action, did: personal.did)
        }
    }

    private func personalSpaceRequest(method: String, query: [String: String], body: Data?, expectedViewer: String) async throws -> (Data, HTTPURLResponse) {
        try requireSocialViewer(expectedViewer)
        // getSpace must reach old PDSes to distinguish unsupported methods from missing consent.
        let fields = try body.map { try JSONDecoder().decode([String: JSONValue].self, from: $0) }
        let skyreader = "at:space/\(expectedViewer)/\(SkyreaderSubscriptions.type)/self"
        if method.hasPrefix("com.atproto.space."), query["space"] == skyreader || fields?["space"]?.string == skyreader || fields?["spaceType"]?.string == SkyreaderSubscriptions.type {
            let action: String = switch method {
            case "com.atproto.space.createSpace": "manage"
            case "com.atproto.space.createRecord": "create"
            case "com.atproto.space.putRecord": "update"
            case "com.atproto.space.deleteRecord": "delete"
            default: "read"
            }
            guard SkyreaderSubscriptions.grants(auth.session?.scope, action: action, did: expectedViewer) else { throw SkyreaderSubscriptions.permissionError }
        } else if method == "com.atproto.space.getDelegationToken", query["space"] == "at:space/\(expectedViewer)/\(PersonalSpaceClient.spaceType)/self" {
            guard SkyreaderSubscriptions.grants(auth.session?.scope, action: "read", did: expectedViewer, spaceType: PersonalSpaceClient.spaceType) else {
                throw PersonalSpaceRequestError(status: 403, code: "InsufficientScope")
            }
        } else if method.hasPrefix("com.atproto.space."), method != "com.atproto.space.getSpace" {
            guard let session = auth.session,
                  OAuthScopePermissions.grants(session.scope, contain: [PersonalSpaceClient.scope], actorDID: session.did)
            else { throw PersonalSpaceRequestError(status: 403, code: "InsufficientScope") }
        }
        if fields?["collection"]?.string == SkyreaderSubscriptions.collection,
           let action = ["com.atproto.repo.createRecord": "create", "com.atproto.repo.putRecord": "update"][method] {
            try auth.requireScopes(["repo:\(SkyreaderSubscriptions.collection)?action=\(action)"])
        }
        if method == "com.atproto.repo.deleteRecord", let body,
           let envelope = try JSONDecoder().decode(JSONValue.self, from: body).object {
            if let collection = envelope["collection"]?.string {
                guard ATProtoOAuthService.grants(auth.session?.scope, contain: ["repo:\(collection)?action=delete"]) else {
                    throw PersonalSpaceRequestError(status: 403, code: "CleanupPermissionRequired")
                }
            }
        }
        let session = try await auth.validSession()
        guard session.did == expectedViewer else { throw ReadStateSyncFailure.accountChanged }
        var request = URLRequest(url: try xrpcURL(base: session.pdsURL, method: method, query: query.mapValues(Optional.some)))
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.timeoutInterval = 20
        if let body {
            request.httpMethod = "POST"
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let response = try await sendAuthorized(request, session: session, requestTransport: spaceTransport)
        try requireSocialViewer(expectedViewer)
        return response
    }

    var currentViewerDID: String? { auth.session?.did }

    func currentDID() async throws -> String {
        try await auth.validSession().did
    }

    /// Raw XRPC envelopes let Quill's shared sources decode their own lexicon models while
    /// keeping signing, service proxying, nonce recovery, and account ownership here.
    func socialServiceGetData(method: String, service: String, query: [String: String] = [:], labelers: [String] = [], expectedViewer: String) async throws -> Data {
        try await socialRequestData(method: method, service: service, queryItems: query.map { URLQueryItem(name: $0.key, value: $0.value) }, labelers: labelers, expectedViewer: expectedViewer)
    }

    func socialServiceGetData(method: String, service: String, queryItems: [URLQueryItem], labelers: [String] = [], expectedViewer: String) async throws -> Data {
        try await socialRequestData(method: method, service: service, queryItems: queryItems, labelers: labelers, expectedViewer: expectedViewer)
    }

    func socialServicePostData(method: String, service: String, body: Data, expectedViewer: String) async throws -> Data {
        try await socialRequestData(method: method, service: service, body: body, expectedViewer: expectedViewer)
    }

    func socialPDSGetData(method: String, query: [String: String] = [:], expectedViewer: String) async throws -> Data {
        try await socialRequestData(method: method, query: query, expectedViewer: expectedViewer)
    }

    func socialPDSPostData(method: String, body: Data, expectedViewer: String) async throws -> Data {
        try await socialRequestData(method: method, body: body, expectedViewer: expectedViewer)
    }

    func socialUploadBlobData(data: Data, mimeType: String, expectedViewer: String) async throws -> Data {
        try await socialRequestData(method: "com.atproto.repo.uploadBlob", body: data,
                                    contentType: mimeType, expectedViewer: expectedViewer)
    }

    func socialPublicPDSGetData(repo: String, method: String, query: [String: String], expectedViewer: String) async throws -> Data {
        try requireSocialViewer(expectedViewer)
        let base = try await resolver.resolvePDSURL(did: repo)
        try requireSocialViewer(expectedViewer)
        var request = URLRequest(url: try xrpcURL(base: base, method: method, query: query.mapValues(Optional.some)))
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, response) = try await transport(request)
        try requireSocialViewer(expectedViewer)
        guard let http = response as? HTTPURLResponse else { throw SocialWireError.badResponse("Missing response.") }
        return try checkedSocialData(data, response: http, method: method)
    }

    private func socialRequestData(method: String, service: String? = nil, query: [String: String] = [:], queryItems: [URLQueryItem]? = nil, labelers: [String] = [],
                                   body: Data? = nil, contentType: String = "application/json",
                                   expectedViewer: String) async throws -> Data {
        try requireSocialViewer(expectedViewer)
        if let body {
            if method == "com.atproto.repo.uploadBlob" {
                try auth.requireScopes(["blob:\(contentType)"])
            } else if method == "com.atproto.repo.applyWrites" {
                let required = try OAuthScopePermissions.applyWritesScopes(body)
                try auth.requireScopes(required)
            } else if ["com.atproto.repo.createRecord", "com.atproto.repo.putRecord", "com.atproto.repo.deleteRecord"].contains(method),
                      let envelope = try JSONSerialization.jsonObject(with: body) as? [String: Any],
                      let collection = envelope["collection"] as? String {
                let actions = method == "com.atproto.repo.createRecord" ? "create" : method == "com.atproto.repo.deleteRecord" ? "delete" : "create&action=update"
                if method == "com.atproto.repo.putRecord" { try requirePutRecordPermission(collection: collection) }
                else { try auth.requireScopes(["repo:\(collection)?action=\(actions)"]) }
            } else if let service {
                let audience = service.replacingOccurrences(of: "#", with: "%23")
                try auth.requireScopes(["rpc:\(method)?aud=\(audience)"])
            }
        }
        let session = try await auth.validSession()
        guard session.did == expectedViewer else { throw ReadStateSyncFailure.accountChanged }
        let items = queryItems ?? query.map { URLQueryItem(name: $0.key, value: $0.value) }
        var request = URLRequest(url: try xrpcURL(base: session.pdsURL, method: method, queryItems: items))
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let service { request.setValue(service, forHTTPHeaderField: "atproto-proxy") }
        if !labelers.isEmpty { request.setValue(labelers.joined(separator: ", "), forHTTPHeaderField: "atproto-accept-labelers") }
        if let body {
            request.httpMethod = "POST"
            request.httpBody = body
            request.setValue(contentType, forHTTPHeaderField: "Content-Type")
        }
        do {
            let (data, response) = try await sendAuthorized(request, session: session)
            try requireSocialViewer(expectedViewer)
            return try checkedSocialData(data, response: response, method: method)
        } catch {
            let failure = error as NSError
            Self.logger.error("Social XRPC \(method, privacy: .public) failed before decoding: \(failure.domain, privacy: .public) \(failure.code)")
            throw error
        }
    }

    private func requireSocialViewer(_ expectedViewer: String) throws {
        guard auth.session?.did == expectedViewer else { throw ReadStateSyncFailure.accountChanged }
        try Task.checkCancellation()
    }

    private func checkedSocialData(_ data: Data, response: HTTPURLResponse, method: String) throws -> Data {
        guard (200..<300).contains(response.statusCode) else {
            // Log only the method/status and a bounded protocol error code, never credentials
            // or the response body (which may include private social content).
            let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
            let rawCode = object?["error"] as? String ?? "Unknown"
            let code = String(rawCode.prefix(64).filter { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_") })
            Self.logger.error("Social XRPC \(method, privacy: .public) failed: HTTP \(response.statusCode), code \(code, privacy: .public)")
            throw SocialWireError.badResponse("XRPC request failed with HTTP \(response.statusCode).")
        }
        return data
    }

    func publicGet<T: Decodable>(_ base: URL, method: String, query: [String: String?] = [:]) async throws -> T {
        let url = try xrpcURL(base: base, method: method, query: query)
        var request = URLRequest(url: url)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        return try await send(request)
    }

    func authorizedGet<T: Decodable>(_ base: URL, method: String, query: [String: String?] = [:]) async throws -> T {
        let session = try await auth.validSession()
        let url = try xrpcURL(base: base, method: method, query: query)
        var request = URLRequest(url: url)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        try await sign(&request, session: session)
        return try await sendWithDPoPRetry(request, session: session)
    }

    func authorizedServiceProxyGet<T: Decodable>(
        method: String,
        service: String,
        query: [String: String?] = [:]
    ) async throws -> T {
        let session = try await auth.validSession()
        let url = try xrpcURL(base: session.pdsURL, method: method, query: query)
        var request = URLRequest(url: url)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(service, forHTTPHeaderField: "atproto-proxy")
        try await sign(&request, session: session)
        return try await sendWithDPoPRetry(request, session: session)
    }

    func authorizedServiceProxyPost<Body: Encodable, T: Decodable>(
        method: String,
        service: String,
        body: Body,
        expectedViewer: String? = nil
    ) async throws -> T {
        let session = try await auth.validSession()
        if let expectedViewer, session.did != expectedViewer { throw ReadStateSyncFailure.accountChanged }
        let url = try xrpcURL(base: session.pdsURL, method: method)
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(service, forHTTPHeaderField: "atproto-proxy")
        request.httpBody = try jsonEncoder.encode(body)
        try await sign(&request, session: session)
        return try await sendWithDPoPRetry(request, session: session)
    }

    func authorizedPost<Body: Encodable, T: Decodable>(_ base: URL, method: String, body: Body, expectedViewer: String? = nil) async throws -> T {
        let session = try await auth.validSession()
        if let expectedViewer, session.did != expectedViewer { throw ReadStateSyncFailure.accountChanged }
        let url = try xrpcURL(base: base, method: method)
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try jsonEncoder.encode(body)
        try await sign(&request, session: session)
        return try await sendWithDPoPRetry(request, session: session)
    }

    /// Signed `com.atproto.repo.getRecord` for the signed-in user's repo. Returns **`nil`** when the record does not exist (404).
    func authorizedRepoGetRecord<Value: Decodable>(collection: String, rkey: String, expectedViewer: String? = nil) async throws -> RepoRecord<Value>? {
        if Self.historicalPrivateCollections.contains(collection) {
            let personal = try await personalSpaceClient()
            if let expectedViewer, personal.did != expectedViewer { throw ReadStateSyncFailure.accountChanged }
            let row: RepoRecord<JSONValue>?
            if let publicRow = try await personal.publicRecord(collection: collection, rkey: rkey) {
                row = publicRow
            } else if try await personal.ensure() != nil {
                row = try await personal.getRecord(collection: collection, rkey: rkey)
            } else { row = nil }
            guard let row else { return nil }
            return RepoRecord(uri: row.uri, cid: row.cid, value: try jsonDecoder.decode(Value.self, from: jsonEncoder.encode(row.value)))
        }
        if Self.privateConfigurationCollections.contains(collection) {
            let client = try await personalSpaceClient()
            if let expectedViewer, client.did != expectedViewer { throw ReadStateSyncFailure.accountChanged }
            let result = try await client.getMigratedRecord(collection: collection, rkey: rkey)
            if result.supported {
                guard let record = result.record else { return nil }
                let value = try JSONDecoder().decode(Value.self, from: JSONEncoder().encode(record.value))
                return RepoRecord(uri: record.uri, cid: record.cid, value: value)
            }
        }
        let session = try await auth.validSession()
        if let expectedViewer, session.did != expectedViewer { throw ReadStateSyncFailure.accountChanged }
        let query: [String: String?] = [
            "repo": session.did,
            "collection": collection,
            "rkey": rkey,
        ]
        let url = try xrpcURL(base: session.pdsURL, method: "com.atproto.repo.getRecord", query: query)

        func parseRepoRecordOptional(_ data: Data, _ http: HTTPURLResponse) throws -> RepoRecord<Value>? {
            if http.statusCode == 404 { return nil }
            guard (200 ..< 300).contains(http.statusCode) else {
                throw SocialWireError.badResponse("XRPC request failed with HTTP \(http.statusCode).")
            }
            return try jsonDecoder.decode(RepoRecord<Value>.self, from: data)
        }

        var request = URLRequest(url: url)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        try await sign(&request, session: session)

        let (data, response) = try await sendAuthorized(request, session: session)
        return try parseRepoRecordOptional(data, response)
    }

    func listRecords<Value: Codable & Sendable>(
        repo: String,
        collection: String,
        limit: Int = 100,
        cursor: String? = nil,
        reverse: Bool? = nil,
        authorized: Bool
    ) async throws -> ListRecordsResponse<Value> {
        if authorized && Self.historicalPrivateCollections.contains(collection) {
            let client = try await personalSpaceClient()
            return try await client.configurationPage(collection: collection, limit: limit, cursor: cursor, reverse: reverse)
        }
        if authorized && Self.privateConfigurationCollections.contains(collection) {
            let client = try await personalSpaceClient()
            if try await client.migrateCollection(collection: collection) {
                let page = try await client.listRecords(collection: collection, cursor: cursor)
                let records = try page.records.map { record in
                    RepoRecord(uri: record.uri, cid: record.cid,
                               value: try JSONDecoder().decode(Value.self, from: JSONEncoder().encode(record.value)))
                }
                return ListRecordsResponse(records: records, cursor: page.cursor)
            }
        }
        let session = authorized ? try await auth.validSession() : nil
        let effectiveRepo = authorized ? (session?.did ?? repo) : repo
        let base: URL
        if let session {
            base = session.pdsURL
        } else {
            base = try await resolver.resolvePDSURL(did: repo)
        }
        let query: [String: String?] = [
            "repo": effectiveRepo,
            "collection": collection,
            "limit": String(limit),
            "cursor": cursor,
            "reverse": reverse.map { $0 ? "true" : "false" }
        ]
        if authorized {
            return try await authorizedGet(base, method: "com.atproto.repo.listRecords", query: query)
        }
        return try await publicGet(base, method: "com.atproto.repo.listRecords", query: query)
    }

    func listAuthorizedGenericRecords(
        collection: String,
        limit: Int = 100,
        cursor: String? = nil
    ) async throws -> GenericListRecordsResponse {
        let session = try await auth.validSession()
        return try await authorizedGet(
            session.pdsURL,
            method: "com.atproto.repo.listRecords",
            query: [
                "repo": session.did,
                "collection": collection,
                "limit": String(limit),
                "cursor": cursor,
            ]
        )
    }

    func listGenericRecords(repo: String, collection: String, limit: Int = 50, cursor: String? = nil, reverse: Bool? = nil) async throws -> GenericListRecordsResponse {
        let base = try await resolver.resolvePDSURL(did: repo)
        return try await publicGet(
            base,
            method: "com.atproto.repo.listRecords",
            query: [
                "repo": repo,
                "collection": collection,
                "limit": String(limit),
                "cursor": cursor,
                "reverse": reverse.map { $0 ? "true" : "false" }
            ]
        )
    }

    func getGenericRecord(repo: String, collection: String, rkey: String) async throws -> GenericRepoRecord {
        let base = try await resolver.resolvePDSURL(did: repo)
        let response: GenericRepoRecord = try await publicGet(
            base,
            method: "com.atproto.repo.getRecord",
            query: ["repo": repo, "collection": collection, "rkey": rkey]
        )
        return response
    }

    func readStateRecord<Value: Codable & Sendable>(
        viewerDid: String, collection: String, rkey: String, cid: String? = nil
    ) async throws -> RepoRecord<Value>? {
        let session = try await auth.validSession()
        guard session.did == viewerDid else { throw ReadStateSyncFailure.accountChanged }
        let url = try xrpcURL(base: session.pdsURL, method: "com.atproto.repo.getRecord",
            query: ["repo": viewerDid, "collection": collection, "rkey": rkey, "cid": cid])
        let result = try await readStateRequest(url: url, session: session, body: nil)
        return try decodeReadStateResponse(data: result.0, response: result.1,
            viewerDid: viewerDid, collection: collection, rkey: rkey, cid: cid)
    }

    func decodeReadStateResponse<Value: Codable & Sendable>(data: Data, response: HTTPURLResponse,
        viewerDid: String, collection: String, rkey: String, cid: String? = nil) throws -> RepoRecord<Value>? {
        if response.statusCode == 404 { return nil }
        // XRPC reports an absent record as a typed 400, not necessarily an HTTP 404.
        // Other 400 responses must remain failures rather than permitting a new manifest.
        if response.statusCode == 400,
           let error = try? JSONDecoder().decode(ReadStateRecordError.self, from: data),
           error.error == "RecordNotFound" { return nil }
        try ReadStateHTTPFailure.check(data, response: response)
        let record = try jsonDecoder.decode(RepoRecord<Value>.self, from: data)
        guard record.uri == "at://\(viewerDid)/\(collection)/\(rkey)",
              let returnedCid = record.cid, !returnedCid.isEmpty,
              cid == nil || cid == returnedCid else { throw ReadStateError.invalidReference }
        guard let envelope = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let value = envelope["value"] else { throw ReadStateError.invalidRecord }
        try ReadStateRecordCID.verify(json: JSONSerialization.data(withJSONObject: value, options: [.withoutEscapingSlashes]), cid: returnedCid)
        return record
    }

    func requireReadStateWriteScopes(viewerDid: String) async throws {
        let session = try await auth.validSession()
        guard session.did == viewerDid else { throw ReadStateSyncFailure.accountChanged }
        guard ATProtoOAuthService.hasPDSReadStateScopes(session.scope) else {
            throw ReadStateSyncFailure.reauthorizationRequired
        }
    }

    /// Explicit null means create-only; omitting swapRecord would silently overwrite.
    func putReadStateRecord<Record: Encodable>(
        viewerDid: String, collection: String, rkey: String, record: Record, expectedCid: String?
    ) async throws -> ReadStateReference {
        let session = try await auth.validSession()
        guard session.did == viewerDid else { throw ReadStateSyncFailure.accountChanged }
        guard ATProtoOAuthService.hasPDSReadStateScopes(session.scope) else {
            throw ReadStateSyncFailure.reauthorizationRequired
        }
        let body = try jsonEncoder.encode(ReadStatePutRecordRequest(repo: viewerDid, collection: collection,
            rkey: rkey, record: AnyEncodable(record), swapRecord: expectedCid))
        let url = try xrpcURL(base: session.pdsURL, method: "com.atproto.repo.putRecord")
        let result = try await readStateRequest(url: url, session: session, body: body)
        try ReadStateHTTPFailure.check(result.0, response: result.1)
        let reference = try jsonDecoder.decode(ReadStateReference.self, from: result.0)
        guard reference.uri == "at://\(viewerDid)/\(collection)/\(rkey)", !reference.cid.isEmpty else {
            throw ReadStateError.invalidReference
        }
        return reference
    }

    private func readStateRequest(url: URL, session: AuthSession, body: Data?) async throws -> (Data, HTTPURLResponse) {
        return try await auth.dpop.withNonceSequence(for: session.pdsURL, exclusive: false, preemptsBackground: body != nil) { [self] in
            guard auth.session?.did == session.did, auth.session?.accessToken == session.accessToken else {
                throw ReadStateSyncFailure.accountChanged
            }
            var request = URLRequest(url: url)
            request.httpMethod = body == nil ? "GET" : "POST"
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Accept")
            if body != nil { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
            for attempt in 0...1 {
                try await sign(&request, session: session)
                let (data, response) = try await URLSession.shared.data(for: request)
                guard let http = response as? HTTPURLResponse else { throw SocialWireError.badResponse("Missing PDS response.") }
                await auth.dpop.updateNonce(from: http)
                if attempt == 0, [400, 401].contains(http.statusCode), http.value(forHTTPHeaderField: "DPoP-Nonce") != nil { continue }
                return (data, http)
            }
            throw SocialWireError.notAuthenticated
        }
    }

    // putRecord may create or update; the PDS enforces the action for the actual key.
    private func requirePutRecordPermission(collection: String) throws {
        if ATProtoOAuthService.grants(auth.session?.scope, contain: ["repo:\(collection)?action=create"]) { return }
        try auth.requireScopes(["repo:\(collection)?action=update"])
    }

    static func publicRecordBody<Record: Encodable>(collection: String, record: Record) throws -> AnyEncodable {
        guard [PDSRecordService.preferences, PDSRecordService.legacyPreferences].contains(collection) else {
            return AnyEncodable(record)
        }
        var fields = try JSONDecoder().decode([String: JSONValue].self, from: JSONEncoder().encode(record))
        fields.removeValue(forKey: "feedPositions")
        fields.removeValue(forKey: "socialTerminology")
        fields.removeValue(forKey: "savedFeedPosts")
        return AnyEncodable(fields)
    }

    func putRecord<Record: Encodable>(collection: String, rkey: String, record: Record, expectedViewer: String? = nil) async throws {
        let expectedViewer = expectedViewer ?? currentViewerDID
        if Self.historicalPrivateCollections.contains(collection) {
            let personal = try await personalSpaceClient()
            if let expectedViewer, personal.did != expectedViewer { throw ReadStateSyncFailure.accountChanged }
            if try await personal.publicRecord(collection: collection, rkey: rkey) == nil,
               try await personal.ensure() != nil,
               try await personal.getRecord(collection: collection, rkey: rkey) != nil {
                let value = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(record))
                _ = try await personal.putRecord(collection: collection, rkey: rkey, record: value)
                return
            }
        }
        if Self.privateConfigurationCollections.contains(collection) {
            let personal = try await personalSpaceClient()
            if let expectedViewer, personal.did != expectedViewer { throw ReadStateSyncFailure.accountChanged }
            _ = try await personal.migrateCollection(collection: collection)
            let value = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(record))
            if collection == PDSRecordService.preferences, rkey == "self", let fields = value.object {
                if try await personal.updatePrivatePreferences({ current in
                    var record = fields
                    record["feedPositions"] = current?["feedPositions"]
                    record["socialTerminology"] = current?["socialTerminology"]
                    record["savedFeedPosts"] = current?["savedFeedPosts"]
                    // Web owns sidebar visibility and may have updated it since the native preference read.
                    if let current {
                        record["showToolsSection"] = current["showToolsSection"]
                        record["hiddenTools"] = current["hiddenTools"]
                    }
                    return record
                }) { return }
            } else if try await personal.putRecord(collection: collection, rkey: rkey, record: value) { return }
        }
        try requirePutRecordPermission(collection: collection)
        let session = try await auth.validSession()
        if let expectedViewer, session.did != expectedViewer { throw ReadStateSyncFailure.accountChanged }
        let body = try PutRecordRequest(repo: session.did, collection: collection, rkey: rkey, record: Self.publicRecordBody(collection: collection, record: record))
        let _: EmptyResponse = try await authorizedPost(session.pdsURL, method: "com.atproto.repo.putRecord", body: body, expectedViewer: expectedViewer)
    }

    @discardableResult
    func createRecord<Record: Encodable>(collection: String, record: Record, expectedViewer: String? = nil) async throws -> String {
        try await createRecordReference(collection: collection, record: record, expectedViewer: expectedViewer).uri
    }

    func createRecordReference<Record: Encodable>(collection: String, record: Record, expectedViewer: String? = nil) async throws -> StrongRef {
        if Self.privateConfigurationCollections.contains(collection) {
            let client = try await personalSpaceClient()
            if let expectedViewer, client.did != expectedViewer { throw ReadStateSyncFailure.accountChanged }
            if try await client.migrateCollection(collection: collection) {
                let value = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(record))
                let created = try await client.createRecord(collection: collection, rkey: DeterministicKeys.generateTID(), record: value)
                guard let cid = created.cid else { throw SocialWireError.badResponse("Missing Personal Record CID.") }
                return StrongRef(uri: created.uri, cid: cid)
            }
        }
        try auth.requireScopes(["repo:\(collection)?action=create"])
        let session = try await auth.validSession()
        if let expectedViewer, session.did != expectedViewer { throw ReadStateSyncFailure.accountChanged }
        let body = try CreateRecordRequest(repo: session.did, collection: collection, record: Self.publicRecordBody(collection: collection, record: record))
        let response: CreateRecordResponse = try await authorizedPost(
            session.pdsURL,
            method: "com.atproto.repo.createRecord",
            body: body, expectedViewer: expectedViewer
        )
        return StrongRef(uri: response.uri, cid: response.cid)
    }

    /// A stable key makes retries safe even when the PDS committed but its response was lost.
    /// Never overwrite a record occupying the key; reconcile only an exact matching payload.
    func createRecordOnce(collection: String, rkey: String, record: [String: JSONValue], expectedViewer: String) async throws -> StrongRef {
        try auth.requireScopes(["repo:\(collection)?action=create"])
        var record = record
        if [PDSRecordService.preferences, PDSRecordService.legacyPreferences].contains(collection) {
            record.removeValue(forKey: "feedPositions")
            record.removeValue(forKey: "socialTerminology")
            record.removeValue(forKey: "savedFeedPosts")
        }
        func readback() async throws -> StrongRef? {
            let existing: RepoRecord<[String: JSONValue]>? = try await authorizedRepoGetRecord(
                collection: collection, rkey: rkey, expectedViewer: expectedViewer)
            guard currentViewerDID == expectedViewer else { throw ReadStateSyncFailure.accountChanged }
            guard let existing else { return nil }
            guard existing.uri == "at://\(expectedViewer)/\(collection)/\(rkey)",
                  existing.value == record, let cid = existing.cid, !cid.isEmpty else {
                throw SocialWireError.badResponse("A Different Post Already Uses This Draft's Record Key.")
            }
            return StrongRef(uri: existing.uri, cid: cid)
        }
        if let reference = try await readback() { return reference }
        let session = try await auth.validSession()
        guard session.did == expectedViewer else { throw ReadStateSyncFailure.accountChanged }
        do {
            let response: CreateRecordResponse = try await authorizedPost(
                session.pdsURL, method: "com.atproto.repo.createRecord",
                body: CreateRecordRequest(repo: expectedViewer, collection: collection, record: AnyEncodable(record), rkey: rkey),
                expectedViewer: expectedViewer)
            guard currentViewerDID == expectedViewer else { throw ReadStateSyncFailure.accountChanged }
            guard response.uri == "at://\(expectedViewer)/\(collection)/\(rkey)", !response.cid.isEmpty else {
                throw SocialWireError.badResponse("The Published Post Response Was Invalid.")
            }
            return StrongRef(uri: response.uri, cid: response.cid)
        } catch {
            let failure = error
            if let reference = try await readback() { return reference }
            throw failure
        }
    }

    func uploadBlob(data: Data, mimeType: String, expectedViewer: String? = nil) async throws -> ATProtoBlob {
        try auth.requireScopes(["blob:\(mimeType)"])
        let session = try await auth.validSession()
        if let expectedViewer, session.did != expectedViewer { throw ReadStateSyncFailure.accountChanged }
        let url = try xrpcURL(base: session.pdsURL, method: "com.atproto.repo.uploadBlob")
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(mimeType, forHTTPHeaderField: "Content-Type")
        request.httpBody = data
        try await sign(&request, session: session)
        let response: UploadBlobResponse = try await sendWithDPoPRetry(request, session: session)
        return response.blob
    }

    func deleteRecord(collection: String, rkey: String, expectedViewer: String? = nil) async throws {
        let expectedViewer = expectedViewer ?? currentViewerDID
        if Self.historicalPrivateCollections.contains(collection) {
            let personal = try await personalSpaceClient()
            if let expectedViewer, personal.did != expectedViewer { throw ReadStateSyncFailure.accountChanged }
            let existing = try await personal.publicRecord(collection: collection, rkey: rkey)
            if try await personal.ensure() != nil,
               try await personal.getRecord(collection: collection, rkey: rkey) != nil {
                // Delete a shadowed private copy first so removing the public row cannot resurrect it.
                try await personal.deleteRecord(collection: collection, rkey: rkey)
                if existing == nil { return }
            }
        }
        if Self.privateConfigurationCollections.contains(collection) {
            let client = try await personalSpaceClient()
            if let expectedViewer, client.did != expectedViewer { throw ReadStateSyncFailure.accountChanged }
            if try await client.migrateCollection(collection: collection) {
                try await client.deleteRecord(collection: collection, rkey: rkey)
                return
            }
        }
        try auth.requireScopes(["repo:\(collection)?action=delete"])
        let session = try await auth.validSession()
        if let expectedViewer, session.did != expectedViewer { throw ReadStateSyncFailure.accountChanged }
        let body = DeleteRecordRequest(repo: session.did, collection: collection, rkey: rkey)
        let _: EmptyResponse = try await authorizedPost(session.pdsURL, method: "com.atproto.repo.deleteRecord", body: body, expectedViewer: expectedViewer)
    }

    private func xrpcURL(base: URL, method: String, query: [String: String?] = [:]) throws -> URL {
        try xrpcURL(base: base, method: method, queryItems: query.compactMap { key, value in
            value.map { URLQueryItem(name: key, value: $0) }
        })
    }

    private func xrpcURL(base: URL, method: String, queryItems: [URLQueryItem]) throws -> URL {
        var components = URLComponents(url: base.appending(path: "xrpc/\(method)"), resolvingAgainstBaseURL: false)
        components?.queryItems = queryItems.isEmpty ? nil : queryItems
        guard let url = components?.url else { throw SocialWireError.invalidURL }
        return url
    }

    private func sign(_ request: inout URLRequest, session: AuthSession) async throws {
        guard let url = request.url else { throw SocialWireError.invalidURL }
        let method = request.httpMethod ?? "GET"
        request.setValue("DPoP \(session.accessToken)", forHTTPHeaderField: "Authorization")
        request.setValue(try await auth.dpop.proof(method: method, url: url, accessToken: session.accessToken), forHTTPHeaderField: "DPoP")
    }

    private func sendWithDPoPRetry<T: Decodable>(_ request: URLRequest, session: AuthSession) async throws -> T {
        let (data, response) = try await sendAuthorized(request, session: session)
        return try decode(data: data, response: response)
    }

    private func sendAuthorized(_ request: URLRequest, session: AuthSession,
                                requestTransport: (@Sendable (URLRequest) async throws -> (Data, URLResponse))? = nil) async throws -> (Data, HTTPURLResponse) {
        let send = requestTransport ?? transport
        return try await auth.dpop.withNonceSequence(for: session.pdsURL, exclusive: false, preemptsBackground: request.httpMethod != "GET") { [self] in
            guard auth.session?.did == session.did, auth.session?.accessToken == session.accessToken else {
                throw ReadStateSyncFailure.accountChanged
            }
            var currentSession = session
            // A resource rejection permits one token refresh; each token gets the existing bounded
            // nonce ceremony. Only the viewer's own PDS may trigger credential recovery.
            for recovery in 0 ... 1 {
                var currentRequest = request
                try Task.checkCancellation()
                try await sign(&currentRequest, session: currentSession)
                for attempt in 1 ... 3 {
                    let (data, response) = try await send(currentRequest)
                    guard let http = response as? HTTPURLResponse else {
                        throw SocialWireError.badResponse("Missing response.")
                    }
                    await auth.dpop.updateNonce(from: http)
                    let nonceChallenge = [400, 401].contains(http.statusCode)
                        && http.value(forHTTPHeaderField: "DPoP-Nonce") != nil
                    if nonceChallenge, attempt < 3 {
                        Self.logger.debug("XRPC DPoP nonce challenge, attempt \(attempt)")
                        currentRequest = request
                        try await sign(&currentRequest, session: currentSession)
                        continue
                    }
                    let invalidToken = Self.isInvalidTokenResponse(http, data: data)
                    if http.statusCode == 401, (!nonceChallenge || invalidToken),
                       Self.hasSameOrigin(request.url, currentSession.pdsURL) {
                        if recovery == 0 {
                            currentSession = try await auth.refreshedSession(rejected: currentSession)
                            break
                        }
                        if invalidToken {
                            auth.invalidateSessionAfterUnauthorizedResponse(rejected: currentSession)
                        }
                    }
                    return (data, http)
                }
            }
            throw SocialWireError.badResponse("XRPC request exhausted authentication recovery.")
        }
    }

    nonisolated static func isInvalidTokenResponse(_ response: HTTPURLResponse, data: Data) -> Bool {
        guard response.statusCode == 401 else { return false }
        let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        let code = (body?["error"] as? String)?.lowercased()
        return ["invalidtoken", "expiredtoken", "invalid_token", "token_expired"].contains(code ?? "")
            || response.value(forHTTPHeaderField: "WWW-Authenticate")?.lowercased()
                .contains("error=\"invalid_token\"") == true
    }

    nonisolated private static func hasSameOrigin(_ lhs: URL?, _ rhs: URL) -> Bool {
        guard let lhs else { return false }
        return lhs.scheme?.lowercased() == rhs.scheme?.lowercased()
            && lhs.host?.lowercased() == rhs.host?.lowercased()
            && (lhs.port ?? 443) == (rhs.port ?? 443)
    }

    private func send<T: Decodable>(_ request: URLRequest) async throws -> T {
        let (data, response) = try await transport(request)
        guard let http = response as? HTTPURLResponse else { throw SocialWireError.badResponse("Missing response.") }
        return try decode(data: data, response: http)
    }

    private func decode<T: Decodable>(data: Data, response: HTTPURLResponse) throws -> T {
        guard (200..<300).contains(response.statusCode) else {
            throw SocialWireError.badResponse("XRPC request failed with HTTP \(response.statusCode).")
        }
        if T.self == EmptyResponse.self {
            return EmptyResponse() as! T
        }
        return try jsonDecoder.decode(T.self, from: data)
    }
}

private struct PutRecordRequest: Encodable {
    let repo: String
    let collection: String
    let rkey: String
    let record: AnyEncodable
}

private struct CreateRecordRequest: Encodable {
    let repo: String
    let collection: String
    let record: AnyEncodable
    var rkey: String? = nil
}

private struct CreateRecordResponse: Decodable {
    let uri: String
    let cid: String
}

private struct UploadBlobResponse: Decodable {
    let blob: ATProtoBlob
}

private struct DeleteRecordRequest: Encodable {
    let repo: String
    let collection: String
    let rkey: String
}

private struct EmptyResponse: Decodable {}

struct AnyEncodable: Encodable {
    private let encodeValue: (Encoder) throws -> Void

    init<T: Encodable>(_ value: T) {
        encodeValue = value.encode(to:)
    }

    func encode(to encoder: Encoder) throws {
        try encodeValue(encoder)
    }
}
