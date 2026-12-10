import AuthenticationServices
import CryptoKit
import Foundation
import OSLog
import SwiftUI

/// Uses **`@Observable`** so views that read **`session`** directly transition when authentication changes.
@MainActor
@Observable
final class ATProtoOAuthService: NSObject, ASWebAuthenticationPresentationContextProviding {
    private static let logger = Logger(subsystem: Bundle.main.bundleIdentifier ?? "TheSocialWire", category: "OAuth")
    private static let persistedSessionKey = "oauth.session.v2"

    private struct PersistedSession: Codable {
        let session: AuthSession
        let dpopPrivateKey: String
        let clientID: String?
    }

    static let featureScopeCatalog = [
        "repo:app.thesocialwire.readState?action=create&action=update&action=delete",
        "repo:app.thesocialwire.readStateChunk?action=create&action=update&action=delete",
        "space:app.thesocialwire.personal?manage=create",
        "space:app.thesocialwire.personal?collection=at.skej.schedule&collection=community.lexicon.calendar.event&collection=app.thesocialwire.scheduleRevision",
        "space:app.thesocialwire.personal?collection=app.thesocialwire.articleDraftHead&collection=app.thesocialwire.articleDraftRevision&collection=app.thesocialwire.articleDraftChunk&collection=app.thesocialwire.entryReadState&collection=com.thesocialwire.entryReadState&collection=com.thesocialwire.preferences",
        "atproto",
        "repo:app.thesocialwire.actor?action=create&action=update",
        "repo:app.thesocialwire.articleDraftHead?action=delete",
        "repo:app.thesocialwire.articleDraftRevision?action=delete",
        "repo:app.thesocialwire.articleDraftChunk?action=delete",
        "repo:app.thesocialwire.readStateJournal?action=delete",
        "repo:app.thesocialwire.readStateJournalShard?action=delete",
        "repo:app.thesocialwire.entryReadState?action=delete",
        "repo:com.thesocialwire.entryReadState?action=delete",
        "repo:com.thesocialwire.preferences?action=delete",
        "repo:app.thesocialwire.scheduleRevision?action=delete",
        "repo:app.thesocialwire.folder?action=create&action=update&action=delete",
        "repo:app.thesocialwire.publicationPrefs?action=create&action=update&action=delete",
        "repo:app.thesocialwire.preferences?action=create&action=update&action=delete",
        "repo:app.thesocialwire.liveEvent?action=create&action=update",
        "repo:site.standard.document?action=create&action=update&action=delete",
        "repo:app.offprint.document.article?action=create&action=update&action=delete",
        "repo:blog.pckt.document?action=create&action=update",
        "blob:text/markdown",
        "blob:application/json",
        "repo:place.stream.key?action=create",
        "repo:place.stream.livestream?action=create&action=update",
        "repo:place.stream.chat.message?action=create",
        "rpc:app.bsky.actor.getProfile?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.bookmark.getBookmarks?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.bookmark.createBookmark?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.bookmark.deleteBookmark?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.feed.searchPosts?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.actor.searchActors?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.actor.getSuggestions?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.notification.listNotifications?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.notification.getUnreadCount?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.notification.updateSeen?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.feed.getPosts?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.graph.getLists?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.actor.putPreferences?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.feed.getSuggestedFeeds?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.unspecced.getPopularFeedGenerators?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.feed.getPostThread?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.feed.getQuotes?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.feed.getAuthorFeed?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.feed.getActorLikes?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.feed.getTimeline?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.feed.getFeed?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.feed.getFeedSkeleton?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.feed.getFeedGenerators?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.feed.getListFeed?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.labeler.getServices?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.feed.getFeedGenerator?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.feed.searchFeedGenerators?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.graph.getFollows?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.graph.getActorStarterPacks?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.unspecced.getTrends?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.draft.createDraft?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.draft.getDrafts?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.draft.updateDraft?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.draft.deleteDraft?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:chat.bsky.convo.listConvos?aud=did:web:api.bsky.chat%23bsky_chat",
        "rpc:chat.bsky.convo.getMessages?aud=did:web:api.bsky.chat%23bsky_chat",
        "rpc:chat.bsky.convo.getConvoForMembers?aud=did:web:api.bsky.chat%23bsky_chat",
        "rpc:chat.bsky.convo.sendMessage?aud=did:web:api.bsky.chat%23bsky_chat",
        "rpc:chat.bsky.convo.addReaction?aud=did:web:api.bsky.chat%23bsky_chat",
        "rpc:chat.bsky.convo.removeReaction?aud=did:web:api.bsky.chat%23bsky_chat",
        "rpc:chat.bsky.convo.updateRead?aud=did:web:api.bsky.chat%23bsky_chat",
        "rpc:chat.bsky.convo.deleteMessageForSelf?aud=did:web:api.bsky.chat%23bsky_chat",
        "rpc:chat.bsky.convo.muteConvo?aud=did:web:api.bsky.chat%23bsky_chat",
        "rpc:chat.bsky.convo.unmuteConvo?aud=did:web:api.bsky.chat%23bsky_chat",
        "rpc:chat.bsky.convo.acceptConvo?aud=did:web:api.bsky.chat%23bsky_chat",
        "rpc:chat.bsky.convo.leaveConvo?aud=did:web:api.bsky.chat%23bsky_chat",
        "rpc:chat.bsky.convo.getConvo?aud=did:web:api.bsky.chat%23bsky_chat",
        "rpc:com.atproto.moderation.createReport?aud=did:plc:ar7c4by46qjdydhdevvrndac%23atproto_labeler",
        "rpc:app.bsky.actor.getPreferences?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.graph.getBlocks?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.graph.getMutes?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.graph.getListMutes?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.graph.getListBlocks?aud=did:web:api.bsky.app%23bsky_appview",
        "rpc:app.bsky.graph.getList?aud=did:web:api.bsky.app%23bsky_appview",
        "repo:app.bsky.actor.profile?action=create&action=update",
        "repo:app.bsky.feed.post?action=create&action=delete",
        "repo:app.bsky.graph.list?action=create&action=update&action=delete",
        "repo:app.bsky.graph.listitem?action=create&action=delete",
        "repo:app.bsky.feed.like?action=create&action=delete",
        "repo:app.bsky.feed.repost?action=create&action=delete",
        "repo:app.bsky.graph.block?action=create&action=delete",
        "repo:app.bsky.graph.follow?action=create&action=delete",
        "repo:community.lexicon.calendar.rsvp?action=create&action=update&action=delete",
        "space:link.latr.personal?manage=create&collection=community.lexicon.bookmarks.bookmark&collection=link.latr.bookmarks.metadata&collection=link.latr.actor.preferences",
        "repo:community.lexicon.bookmarks.bookmark?action=create&action=update&action=delete",
        "include:link.latr.authFull",
        "repo:link.latr.saved.external?action=delete",
        "repo:link.latr.saved.item?action=delete",
        "repo:com.latr.saved.external?action=delete",
        "repo:com.latr.saved.item?action=delete",
        "repo:network.cosmik.card?action=create&action=update",
        "repo:network.cosmik.collectionLink?action=create&action=delete",
        "repo:network.cosmik.collectionLinkRemoval?action=create",
        "repo:network.cosmik.connection?action=create&action=update&action=delete",
        "include:site.standard.authSocial",
        "repo:app.skyreader.feed.subscription?action=create&action=update&action=delete",
        "space:app.skyreader.space.subscriptions?skey=self&collection=app.skyreader.feed.subscription&action=read&action=create&action=update&action=delete&manage=create",
        "repo:site.standard.graph.subscription?action=create&action=delete",
        "repo:app.standard-reader.listSave?action=create&action=update&action=delete",
        "repo:app.standard-reader.list?action=create&action=delete",
        "repo:app.userinput.discussion?action=create",
        "repo:app.userinput.upvote?action=create&action=update",
        "blob:image/*",
        "blob:video/mp4",
        "rpc:com.atproto.repo.uploadBlob?aud=*",
        "rpc:app.bsky.video.getUploadLimits?aud=*",
        "space:app.thesocialwire.personal?collection=app.thesocialwire.podcast.subscription&collection=app.thesocialwire.podcast.progress&collection=app.thesocialwire.podcast.settings",
        "repo:app.thesocialwire.podcast.clip?action=create&action=update&action=delete",
        "blob:audio/*"
    ].joined(separator: " ")

    // Ask for the complete supported catalog once, at initial sign-in.
    static let scopes = featureScopeCatalog

    /// Network/background callers can fail without launching an unexpected browser.
    func requireScopes(_ required: Set<String>) throws {
        guard let current = session else { throw SocialWireError.notAuthenticated }
        guard OAuthScopePermissions.grants(current.scope, contain: required, actorDID: current.did) else {
            throw SocialWireError.badResponse("Sign Out And Sign In Again To Update Your Account Permissions.")
        }
    }

    static func grants(_ raw: String?, contain required: Set<String>) -> Bool {
        OAuthScopePermissions.grants(raw, contain: required)
    }

    private(set) var session: AuthSession? {
        didSet {
            sessionChangeHandler?(session)
        }
    }
    private(set) var reauthorizationRequired = false
    @ObservationIgnored private var sessionChangeHandler: ((AuthSession?) -> Void)?

    // Existing sessions remain usable until the viewer explicitly opts into PDS history.
    static let pdsReadStateScopes: Set<String> = [
        "repo:app.thesocialwire.readState?action=create&action=update&action=delete",
        "repo:app.thesocialwire.readStateChunk?action=create&action=update",
    ]

    static let requiredFeatureScopes: Set<String> = [
        "repo:app.standard-reader.list?action=create&action=delete",
        "repo:app.standard-reader.listSave?action=create&action=update&action=delete",
        "include:site.standard.authSocial",
        "repo:app.userinput.discussion?action=create",
        "repo:app.userinput.upvote?action=create&action=update",
        "blob:image/*",
        "repo:network.cosmik.card?action=create&action=update",
        "repo:network.cosmik.collectionLink?action=create&action=delete",
        "repo:network.cosmik.collectionLinkRemoval?action=create",
        "repo:network.cosmik.connection?action=create&action=update&action=delete",
    ]

    let dpop = DPoPService()
    private let keychain: any OAuthSessionStoring
    @ObservationIgnored private let tokenTransport: @Sendable (URLRequest) async throws -> (Data, URLResponse)
    @ObservationIgnored private var refreshTask: Task<AuthSession, Error>?
    /// Stable through access/refresh token rotation; replaced for each explicit login or logout.
    var loginIdentity: UUID { sessionRevision }
    @ObservationIgnored private var sessionRevision = UUID()
    private let resolver = ATProtoResolver()

    private var pkceVerifier: String?
    private var pendingDID: String?
    private var pendingPDSURL: URL?
    private var pendingTokenEndpoint: URL?
    private var pendingAuthorizationIssuer: String?
    private var pendingOAuthState: String?
    private var pendingSessionRevision: UUID?
    private var webAuthenticationSession: ASWebAuthenticationSession?

    init(
        keychain: any OAuthSessionStoring = KeychainStore(),
        tokenTransport: @escaping @Sendable (URLRequest) async throws -> (Data, URLResponse) = {
            try await URLSession.shared.data(for: $0)
        }
    ) {
        self.keychain = keychain
        self.tokenTransport = tokenTransport
        super.init()
    }

#if DEBUG
    func configureNewsShellFixtureSession() {
        session = AuthSession(
            did: "did:plc:fixture", pdsURL: URL(string: "https://pds.example.test")!,
            tokenEndpoint: URL(string: "https://pds.example.test/oauth/token")!,
            accessToken: "fixture", refreshToken: "fixture", tokenType: "DPoP",
            scope: Self.featureScopeCatalog, expiresAt: .distantFuture)
    }
#endif

    func setSessionChangeHandler(_ handler: @escaping (AuthSession?) -> Void) {
        sessionChangeHandler = handler
        handler(session)
    }

    func restoreSession() async {
        Self.logger.debug("OAuth restore started")
        if let persisted = persistedSession() {
            await restore(persisted)
            return
        }

        guard
            let did = keychain.string(for: "oauth.did"),
            let refreshToken = keychain.string(for: "oauth.refreshToken"),
            let pdsString = keychain.string(for: "oauth.pdsURL"),
            let pdsURL = URL(string: pdsString),
            let tokenString = keychain.string(for: "oauth.tokenEndpoint"),
            let tokenEndpoint = URL(string: tokenString),
            let rawKey = keychain.string(for: "oauth.dpopKey")
        else {
            Self.logger.debug("OAuth restore found no complete persisted session")
            clearSession()
            return
        }

        let restored = AuthSession(
            did: did, pdsURL: pdsURL, tokenEndpoint: tokenEndpoint,
            accessToken: keychain.string(for: "oauth.accessToken") ?? "",
            refreshToken: refreshToken,
            tokenType: keychain.string(for: "oauth.tokenType") ?? "DPoP",
            scope: keychain.string(for: "oauth.scope"),
            expiresAt: Date(timeIntervalSince1970: TimeInterval(keychain.string(for: "oauth.expiresAt") ?? "") ?? 0)
        )
        await restore(PersistedSession(session: restored, dpopPrivateKey: rawKey,
            clientID: keychain.string(for: "oauth.clientID")))
    }

    private func persistedSession() -> PersistedSession? {
        guard let encoded = keychain.string(for: Self.persistedSessionKey),
              let data = Data(base64Encoded: encoded),
              let persisted = try? JSONDecoder().decode(PersistedSession.self, from: data)
        else { return nil }
        return persisted
    }

    private func restore(_ persisted: PersistedSession) async {
        let restored = persisted.session
        // Never relabel a Beta refresh token as a Production token. Older records can migrate
        // only when they contain an explicit client_id claim; opaque/unbound records reauthorize.
        guard Self.persistedClientID(stored: persisted.clientID, accessToken: restored.accessToken)
                == ATProtoOAuthConfig.clientID else {
            requireReauthorization()
            return
        }
        let revision = sessionRevision
        await dpop.replacePrivateKey(base64: persisted.dpopPrivateKey)
        guard sessionRevision == revision else { return }
        persistSessionRecord(restored, dpopPrivateKey: persisted.dpopPrivateKey)
        session = restored
        guard restored.expiresAt.timeIntervalSinceNow <= 60 else { return }
        do {
            _ = try await refreshedSession(rejected: restored)
        } catch {
            // Keep the bound session on offline/5xx failures so the next request can retry.
            Self.logger.error("OAuth restore refresh failed")
        }
    }

    nonisolated static func persistedClientID(stored: String?, accessToken: String) -> String? {
        if let stored, !stored.isEmpty { return stored }
        let segments = accessToken.split(separator: ".", omittingEmptySubsequences: false)
        guard segments.count == 3 else { return nil }
        var payload = String(segments[1]).replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        payload += String(repeating: "=", count: (4 - payload.count % 4) % 4)
        guard let data = Data(base64Encoded: payload),
              let claims = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let clientID = claims["client_id"] as? String, !clientID.isEmpty else { return nil }
        // This is a migration hint from credentials already stored on this device, not token
        // verification. The current issuer and Gateway still validate every authenticated call.
        return clientID
    }

    func signIn(handle: String, requireDelegatedSpace: Bool = false) async throws {
        sessionRevision = UUID()
        refreshTask?.cancel()
        refreshTask = nil
        reauthorizationRequired = false
        try await authorize(handle: handle, requireDelegatedSpace: requireDelegatedSpace)
    }

    private func authorize(handle: String, requireDelegatedSpace: Bool) async throws {
        let revision = sessionRevision
        defer { resetPendingOAuthState() }
        let did = try await resolver.resolveDID(handleOrDID: handle)
        guard sessionRevision == revision else { throw CancellationError() }
        let pdsURL = try await resolver.resolvePDSURL(did: did)
        Self.logger.debug("OAuth identity resolved; PDS origin is \(pdsURL.scheme ?? "unknown", privacy: .public)://\(pdsURL.host ?? "unknown", privacy: .public)")
        let asMetadata = try await Self.fetchAuthorizationServerMetadata(pdsURL: pdsURL)
        let supportsSpaces = try await Self.pdsSupportsPersonalSpaces(pdsURL: pdsURL)
        var requestedScopes = Self.personalSpaceAwareScopes(Self.scopes, supported: supportsSpaces)
        Self.logger.debug("OAuth authorization metadata loaded from issuer \(asMetadata.issuer, privacy: .public)")

        guard sessionRevision == revision else { throw CancellationError() }
        let verifier = Self.generateCodeVerifier()
        let challenge = Self.codeChallenge(from: verifier)
        let state = UUID().uuidString

        pkceVerifier = verifier
        pendingDID = did
        pendingPDSURL = pdsURL
        pendingTokenEndpoint = asMetadata.tokenEndpoint
        pendingAuthorizationIssuer = asMetadata.issuer
        pendingOAuthState = state
        pendingSessionRevision = revision

        let requestURI: String
        do {
            requestURI = try await pushedAuthorizationRequest(metadata: asMetadata, codeChallenge: challenge, state: state, loginHint: did, requestedScopes: requestedScopes)
        } catch OptionalSkyreaderScopeError.invalidScope {
            guard sessionRevision == revision else { throw CancellationError() }
            requestedScopes = requestedScopes.split(separator: " ").filter { $0 != Substring(SkyreaderSubscriptions.scope) }.joined(separator: " ")
            requestURI = try await pushedAuthorizationRequest(metadata: asMetadata, codeChallenge: challenge, state: state, loginHint: did, requestedScopes: requestedScopes)
        }
        guard sessionRevision == revision else { throw CancellationError() }
        let authURL = try Self.authorizationRedirectURL(
            authorizationEndpoint: asMetadata.authorizationEndpoint,
            requestURI: requestURI
        )
        Self.logger.debug("OAuth PAR succeeded; starting web authentication session")

        do {
            let callbackURL: URL = try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<URL, Error>) in
                let completion: @Sendable (URL?, Error?) -> Void = { url, error in
                    Task { @MainActor in
                        self.webAuthenticationSession = nil
                        if let error {
                            Self.logger.error("OAuth web session completed with error: \(error.localizedDescription, privacy: .public)")
                            continuation.resume(throwing: error)
                        } else if let url {
                            let callbackKeys = URLComponents(url: url, resolvingAgainstBaseURL: false)?
                                .queryItems?
                                .map(\.name)
                                .sorted()
                                .joined(separator: ", ") ?? "none"
                            Self.logger.debug("OAuth web session returned a callback containing keys: \(callbackKeys, privacy: .public)")
                            continuation.resume(returning: url)
                        } else {
                            continuation.resume(throwing: SocialWireError.badResponse("OAuth callback did not include a URL."))
                        }
                    }
                }
                let webSession = ASWebAuthenticationSession(
                    url: authURL,
                    callbackURLScheme: ATProtoOAuthConfig.callbackURLScheme,
                    completionHandler: completion
                )
                webSession.presentationContextProvider = self
                webSession.prefersEphemeralWebBrowserSession = false
                webAuthenticationSession = webSession
                guard webSession.start() else {
                    webAuthenticationSession = nil
                    continuation.resume(throwing: SocialWireError.badResponse("Could not start the OAuth browser session."))
                    return
                }
            }
            try await handleCallbackURL(callbackURL, requireSpace: requireDelegatedSpace && supportsSpaces)
            Self.logger.notice("OAuth sign-in completed successfully")
        } catch {
            Self.logger.error("OAuth sign-in failed: \(error.localizedDescription, privacy: .public)")
            webAuthenticationSession?.cancel()
            webAuthenticationSession = nil
            resetPendingOAuthState()
            throw error
        }
    }

    private func handleCallbackURL(_ url: URL, requireSpace: Bool) async throws {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            throw SocialWireError.badResponse("Invalid OAuth callback URL.")
        }
        let query = try Self.validatedCallbackParameters(
            components, expectedState: pendingOAuthState, expectedIssuer: pendingAuthorizationIssuer
        )

        if let oauthError = query["error"], !oauthError.isEmpty {
            let desc = query["error_description"] ?? oauthError
            resetPendingOAuthState()
            if Self.isOAuthCancellation(code: oauthError, description: desc) {
                throw CancellationError()
            }
            throw SocialWireError.badResponse("OAuth error: \(desc)")
        }

        guard let code = query["code"], !code.isEmpty else {
            resetPendingOAuthState()
            throw SocialWireError.badResponse("OAuth callback missing code.")
        }
        guard
            let verifier = pkceVerifier,
            let did = pendingDID,
            let pdsURL = pendingPDSURL,
            let tokenEndpoint = pendingTokenEndpoint
        else {
            resetPendingOAuthState()
            throw SocialWireError.badResponse("OAuth session state was lost.")
        }

        guard let revision = pendingSessionRevision, sessionRevision == revision else { throw CancellationError() }
        let tokens = try await exchangeCode(code: code, verifier: verifier, tokenEndpoint: tokenEndpoint)
        guard sessionRevision == revision else { throw CancellationError() }
        guard tokens.subject == did else { throw SocialWireError.badResponse("OAuth Account Did Not Match The Requested Account.") }
        try Self.validateInitialScope(tokens.scope)
        if requireSpace && !OAuthScopePermissions.grants(tokens.scope ?? "", contain: [PersonalSpaceClient.scope, PersonalSpaceClient.schedulingScope, PersonalSpaceClient.migrationScope], actorDID: did) {
            throw SocialWireError.badResponse("The delegated account did not grant the personal Space permissions needed for drafts and scheduling. Reauthorize the account and approve personal Space access.")
        }
        await persist(did: did, pdsURL: pdsURL, tokenEndpoint: tokenEndpoint,
            tokens: tokens, expectedRevision: revision)
        guard sessionRevision == revision else { throw CancellationError() }
        resetPendingOAuthState()
    }

    static func isUserCancellation(_ error: Error) -> Bool {
        if error is CancellationError {
            return true
        }

        let error = error as NSError
        let browserCancelled = error.domain == ASWebAuthenticationSessionError.errorDomain
            && error.code == ASWebAuthenticationSessionError.Code.canceledLogin.rawValue
        let requestCancelled = error.domain == NSURLErrorDomain
            && error.code == NSURLErrorCancelled
        let cocoaCancelled = error.domain == NSCocoaErrorDomain
            && error.code == CocoaError.userCancelled.rawValue
        if browserCancelled || requestCancelled || cocoaCancelled {
            return true
        }

        if let underlyingError = error.userInfo[NSUnderlyingErrorKey] as? Error {
            return isUserCancellation(underlyingError)
        }
        return false
    }

    static func isOAuthCancellation(code: String, description: String?) -> Bool {
        let normalizedCode = code.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if ["access_denied", "cancelled", "canceled"].contains(normalizedCode) {
            return true
        }

        let normalizedDescription = description?
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
        return normalizedDescription == "cancelled" || normalizedDescription == "canceled"
    }

    func signOut() {
        clearSession()
        reauthorizationRequired = false
    }

    /// Revokes the refresh token at the authorization server (RFC 7009), then clears local
    /// credentials. Revocation is best effort: a failure must never keep a removed account's
    /// session on this device. Delegated-account unlink uses this, matching web.
    func revokeAndSignOut() async {
        defer { signOut() }
        guard let current = session,
              let metadata = try? await Self.fetchAuthorizationServerMetadata(pdsURL: current.pdsURL),
              let endpoint = metadata.revocationEndpoint else { return }
        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = [
            "token": current.refreshToken,
            "token_type_hint": "refresh_token",
            "client_id": ATProtoOAuthConfig.clientID,
        ]
        .map { "\(Self.formEncode($0.key))=\(Self.formEncode($0.value))" }
        .joined(separator: "&")
        .data(using: .utf8)
        for attempt in 1 ... 2 {
            guard let proof = try? await dpop.proof(method: "POST", url: endpoint) else { return }
            request.setValue(proof, forHTTPHeaderField: "DPoP")
            guard let (_, response) = try? await tokenTransport(request),
                  let http = response as? HTTPURLResponse else { return }
            await dpop.updateNonce(from: http)
            guard Self.shouldRetryDPoPAfterNonceChallenge(http), attempt < 2 else { return }
        }
    }

    func validSession() async throws -> AuthSession {
        guard let current = session else { throw SocialWireError.notAuthenticated }
        if current.expiresAt.timeIntervalSinceNow > 60 { return current }
        return try await refreshedSession(rejected: current)
    }

    /// Coalesce expired-token and rejected-token recovery. A late response cannot replace a
    /// different login or resurrect credentials after Sign Out.
    func refreshedSession(rejected: AuthSession) async throws -> AuthSession {
        guard let current = session, current.did == rejected.did else {
            throw SocialWireError.notAuthenticated
        }
        if current.accessToken != rejected.accessToken { return current }
        if let refreshTask { return try await refreshTask.value }
        let revision = sessionRevision
        let task = Task<AuthSession, Error> { @MainActor in
            do {
                let tokens = try await self.refreshTokens(
                    refreshToken: current.refreshToken, tokenEndpoint: current.tokenEndpoint)
                guard self.sessionRevision == revision else { throw CancellationError() }
                // A consent upgrade can replace tokens without changing the reader login identity.
                guard self.session?.accessToken == current.accessToken else {
                    guard let upgraded = self.session, upgraded.did == current.did else { throw CancellationError() }
                    return upgraded
                }
                await self.persist(did: current.did, pdsURL: current.pdsURL,
                    tokenEndpoint: current.tokenEndpoint, tokens: tokens, expectedRevision: revision)
                guard self.sessionRevision == revision, let session = self.session else {
                    throw CancellationError()
                }
                return session
            } catch {
                if self.sessionRevision == revision, self.session?.accessToken == current.accessToken, error is OAuthCredentialsRejected {
                    self.requireReauthorization()
                    throw SocialWireError.notAuthenticated
                }
                throw error
            }
        }
        refreshTask = task
        defer { if sessionRevision == revision { refreshTask = nil } }
        return try await task.value
    }

    func invalidateSessionAfterUnauthorizedResponse(rejected: AuthSession) {
        guard session?.did == rejected.did, session?.accessToken == rejected.accessToken else { return }
        requireReauthorization()
    }

    private func requireReauthorization() {
        clearSession()
        reauthorizationRequired = true
    }

    private struct OAuthCredentialsRejected: Error {}

    nonisolated func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        // ASWebAuthenticationSession always invokes this on the main thread, so the main-actor
        // anchor creation is safe to assume isolated here.
        MainActor.assumeIsolated { ASPresentationAnchor() }
    }

    /// Builds the browser authorization redirect after PAR (`client_id` + `request_uri` only).
    static func authorizationRedirectURL(authorizationEndpoint: URL, requestURI: String) throws -> URL {
        var components = URLComponents(url: authorizationEndpoint, resolvingAgainstBaseURL: false)
        components?.queryItems = [
            URLQueryItem(name: "client_id", value: ATProtoOAuthConfig.clientID),
            URLQueryItem(name: "request_uri", value: requestURI)
        ]
        guard let url = components?.url else { throw SocialWireError.invalidURL }
        return url
    }

    /// Field map for the pushed-authorization-request body (for tests).
    static func parRequestFields(codeChallenge: String, state: String, loginHint: String, requestedScopes: String = scopes) -> [String: String] {
        [
            "response_type": "code",
            "client_id": ATProtoOAuthConfig.clientID,
            "code_challenge": codeChallenge,
            "code_challenge_method": "S256",
            "redirect_uri": ATProtoOAuthConfig.redirectURI,
            "scope": requestedScopes,
            "state": state,
            "login_hint": loginHint
        ]
    }

    private enum OptionalSkyreaderScopeError: Error { case invalidScope }

    private func pushedAuthorizationRequest(
        metadata: AuthorizationServerMetadata,
        codeChallenge: String,
        state: String,
        loginHint: String, requestedScopes: String
    ) async throws -> String {
        let parURL = metadata.pushedAuthorizationRequestEndpoint
        let fields = Self.parRequestFields(codeChallenge: codeChallenge, state: state, loginHint: loginHint, requestedScopes: requestedScopes)
        let body = fields
            .map { key, value in "\(Self.formEncode(key))=\(Self.formEncode(value))" }
            .joined(separator: "&")

        var request = URLRequest(url: parURL)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = body.data(using: .utf8)

        /// ATProto auth servers typically answer the first PAR with `401` + `DPoP-Nonce` (`use_dpop_nonce`); retry with a proof that includes the nonce.
        for attempt in 1 ... 3 {
            request.setValue(try await dpop.proof(method: "POST", url: parURL), forHTTPHeaderField: "DPoP")
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse else {
                throw SocialWireError.badResponse("Missing PAR response.")
            }
            Self.logger.debug("OAuth PAR attempt \(attempt) returned HTTP \(http.statusCode); nonce challenge: \(http.value(forHTTPHeaderField: "DPoP-Nonce") != nil)")
            await dpop.updateNonce(from: http)
            if (200 ..< 300).contains(http.statusCode) {
                return try Self.parsePARSuccess(data: data)
            }
            if Self.shouldRetryDPoPAfterNonceChallenge(http), attempt < 3 {
                continue
            }
            if http.statusCode == 400, requestedScopes.split(separator: " ").contains(Substring(SkyreaderSubscriptions.scope)),
               (try? JSONDecoder().decode(OAuthErrorJSON.self, from: data))?.error == "invalid_scope" {
                throw OptionalSkyreaderScopeError.invalidScope
            }
            throw SocialWireError.badResponse(Self.describeOAuthFailure(label: "PAR", url: parURL, status: http.statusCode, data: data))
        }
        throw SocialWireError.badResponse("OAuth PAR: exhausted DPoP nonce retries.")
    }

    private static func parsePARSuccess(data: Data) throws -> String {
        try JSONDecoder().decode(PARResponse.self, from: data).requestURI
    }

    /// True when the server is asking for a fresh DPoP proof with the nonce from `DPoP-Nonce` (common on first PAR / token POST).
    private static func shouldRetryDPoPAfterNonceChallenge(_ http: HTTPURLResponse) -> Bool {
        guard http.value(forHTTPHeaderField: "DPoP-Nonce") != nil else { return false }
        return http.statusCode == 400 || http.statusCode == 401
    }

    private struct OAuthErrorJSON: Decodable {
        let error: String?
        let errorDescription: String?

        enum CodingKeys: String, CodingKey {
            case error
            case errorDescription = "error_description"
        }
    }

    private static func describeOAuthFailure(label: String, url: URL, status: Int, data: Data) -> String {
        let raw = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let trimmed = raw.count > 400 ? String(raw.prefix(400)) + "…" : raw
        if let decoded = try? JSONDecoder().decode(OAuthErrorJSON.self, from: data), let err = decoded.error {
            let extra = decoded.errorDescription.map { " — \($0)" } ?? ""
            return "\(label) HTTP \(status) (\(url.host ?? url.absoluteString)): \(err)\(extra)"
        }
        if !trimmed.isEmpty {
            return "\(label) HTTP \(status): \(trimmed)"
        }
        return "\(label) HTTP \(status) (\(url.absoluteString))"
    }

    static func personalSpaceAwareScopes(_ scopes: String, supported: Bool) -> String {
        guard !supported else { return scopes }
        return scopes.split(separator: " ").filter { !$0.hasPrefix("space:") }.joined(separator: " ")
    }

    nonisolated static func isUnsupportedSpacesResponse(status: Int, code: String?, message: String?) -> Bool {
        if status == 404, code == "InvalidRequest", message == "Unknown handler" { return true }
        return [400, 404, 501].contains(status) && [
            "MethodNotImplemented", "MethodNotFound", "UnknownMethod",
            "NotImplemented", "XRPCNotSupported", "XrpcNotSupported",
        ].contains(code ?? "")
    }

    /// An authentication challenge alone may come from the PDS front door for any method.
    static func personalSpaceCapability(status: Int, data: Data, validatingGetSpace: Bool = false) throws -> Bool? {
        guard data.count <= 64 * 1024,
              let body = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw SocialWireError.badResponse("Could Not Determine Whether This PDS Supports Spaces. Retry Sign-In.")
        }
        let code = body["error"] as? String
        let message = body["message"] as? String
        if isUnsupportedSpacesResponse(status: status, code: code, message: message) { return false }
        if validatingGetSpace {
            if status == 400, code == "InvalidRequest", let message,
               ["Invalid com.atproto.space.getSpace params: Missing required key \"space\"",
                "Invalid com.atproto.space.getSpace params: Missing required key 'space'"].contains(message) { return true }
        } else {
            if (200..<300).contains(status), body["spaces"] is [Any] { return true }
            if [401, 403].contains(status), ["AuthMissing", "AuthRequired", "AuthenticationRequired", "InsufficientScope"].contains(code ?? "") {
                return nil
            }
        }
        throw SocialWireError.badResponse("Could Not Determine Whether This PDS Supports Spaces. Retry Sign-In.")
    }

    private static func pdsSupportsPersonalSpaces(pdsURL: URL) async throws -> Bool {
        for method in ["listSpaces", "getSpace"] {
            var request = URLRequest(url: pdsURL.appending(path: "xrpc/com.atproto.space." + method))
            request.timeoutInterval = 15
            request.setValue("application/json", forHTTPHeaderField: "Accept")
            let (data, response) = try await PDSNoRedirectSession.session.data(for: request)
            guard let http = response as? HTTPURLResponse else { break }
            if let answer = try personalSpaceCapability(status: http.statusCode, data: data, validatingGetSpace: method == "getSpace") {
                return answer
            }
        }
        throw SocialWireError.badResponse("Could Not Determine Whether This PDS Supports Spaces. Retry Sign-In.")
    }

    static func validatedIssuerURL(_ issuers: [String]) throws -> URL {
        guard issuers.count == 1, let issuer = issuers.first,
              let components = URLComponents(string: issuer),
              components.scheme == "https", let host = components.host, !host.isEmpty,
              components.user == nil, components.password == nil,
              components.path.isEmpty, components.query == nil, components.fragment == nil,
              components.port != 443, let url = components.url, url.absoluteString == issuer else {
            throw SocialWireError.badResponse("Invalid authorization server issuer URL.")
        }
        return url
    }

    static func validatedCallbackParameters(
        _ components: URLComponents, expectedState: String?, expectedIssuer: String?
    ) throws -> [String: String] {
        guard let redirect = URLComponents(string: ATProtoOAuthConfig.redirectURI),
              components.scheme == redirect.scheme, components.host == redirect.host,
              components.port == redirect.port, components.path == redirect.path,
              components.user == nil, components.password == nil, components.fragment == nil else {
            throw SocialWireError.badResponse("Invalid OAuth callback URL.")
        }
        var query: [String: String] = [:]
        for item in components.queryItems ?? [] {
            guard query[item.name] == nil, let value = item.value else {
                throw SocialWireError.badResponse("Invalid OAuth callback parameters.")
            }
            query[item.name] = value
        }
        guard let expectedState, !expectedState.isEmpty, query["state"] == expectedState else {
            throw SocialWireError.badResponse("OAuth state mismatch.")
        }
        guard let expectedIssuer, !expectedIssuer.isEmpty, query["iss"] == expectedIssuer else {
            throw SocialWireError.badResponse("OAuth issuer mismatch.")
        }
        return query
    }

    static func validateInitialScope(_ scope: String?) throws {
        guard let scope, scope.split(separator: " ").contains("atproto") else {
            throw SocialWireError.badResponse("OAuth response missing required account permission.")
        }
    }

    private static func fetchAuthorizationServerMetadata(pdsURL: URL) async throws -> AuthorizationServerMetadata {
        let protectedResourceURL = pdsURL.appending(path: ".well-known/oauth-protected-resource")
        let protected: OAuthProtectedResourceMetadata = try await fetchJSON(protectedResourceURL)
        let issuerURL = try validatedIssuerURL(protected.authorizationServers)
        let asMetadataURL = issuerURL.appending(path: ".well-known/oauth-authorization-server")
        let metadata: AuthorizationServerMetadata = try await fetchJSON(asMetadataURL)
        guard metadata.issuer == issuerURL.absoluteString else {
            throw SocialWireError.badResponse("OAuth authorization server issuer mismatch.")
        }
        return metadata
    }

    private static func fetchJSON<T: Decodable>(_ url: URL) async throws -> T {
        var request = URLRequest(url: url)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, response) = try await PDSNoRedirectSession.session.data(for: request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200,
              http.mimeType?.lowercased() == "application/json" else {
            throw SocialWireError.badResponse("Request failed for \(url.absoluteString).")
        }
        return try JSONDecoder().decode(T.self, from: data)
    }

    private func exchangeCode(code: String, verifier: String, tokenEndpoint: URL) async throws -> TokenResponse {
        try await tokenRequest(
            tokenEndpoint: tokenEndpoint,
            fields: [
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": ATProtoOAuthConfig.redirectURI,
                "client_id": ATProtoOAuthConfig.clientID,
                "code_verifier": verifier
            ]
        )
    }

    private func refreshTokens(refreshToken: String, tokenEndpoint: URL) async throws -> TokenResponse {
        try await tokenRequest(
            tokenEndpoint: tokenEndpoint,
            fields: [
                "grant_type": "refresh_token",
                "refresh_token": refreshToken,
                "client_id": ATProtoOAuthConfig.clientID
            ]
        )
    }

    private func tokenRequest(tokenEndpoint: URL, fields: [String: String]) async throws -> TokenResponse {
        var request = URLRequest(url: tokenEndpoint)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = fields
            .map { key, value in "\(Self.formEncode(key))=\(Self.formEncode(value))" }
            .joined(separator: "&")
            .data(using: .utf8)

        for attempt in 1 ... 3 {
            request.setValue(try await dpop.proof(method: "POST", url: tokenEndpoint), forHTTPHeaderField: "DPoP")
            let (data, response) = try await tokenTransport(request)
            guard let http = response as? HTTPURLResponse else {
                throw SocialWireError.badResponse("Missing token response.")
            }
            Self.logger.debug("OAuth token attempt \(attempt) returned HTTP \(http.statusCode); nonce challenge: \(http.value(forHTTPHeaderField: "DPoP-Nonce") != nil)")
            await dpop.updateNonce(from: http)
            if (200 ..< 300).contains(http.statusCode) {
                return try JSONDecoder().decode(TokenResponse.self, from: data)
            }
            if Self.shouldRetryDPoPAfterNonceChallenge(http), attempt < 3 {
                continue
            }
            if [400, 401].contains(http.statusCode),
               let failure = try? JSONDecoder().decode(OAuthErrorJSON.self, from: data),
               ["invalid_grant", "invalid_client", "unauthorized_client"].contains(failure.error ?? "") {
                throw OAuthCredentialsRejected()
            }
            throw SocialWireError.badResponse(Self.describeOAuthFailure(label: "Token", url: tokenEndpoint, status: http.statusCode, data: data))
        }
        throw SocialWireError.badResponse("OAuth token: exhausted DPoP nonce retries.")
    }

    private func persist(did: String, pdsURL: URL, tokenEndpoint: URL, tokens: TokenResponse,
                         expectedRevision: UUID) async {
        let next = AuthSession(
            did: did,
            pdsURL: pdsURL,
            tokenEndpoint: tokenEndpoint,
            accessToken: tokens.accessToken,
            refreshToken: tokens.refreshToken,
            tokenType: tokens.tokenType,
            scope: tokens.scope ?? session?.scope ?? keychain.string(for: "oauth.scope") ?? "atproto",
            expiresAt: Date().addingTimeInterval(tokens.expiresIn ?? 3600)
        )
        let rawKey = await dpop.exportPrivateKey()
        guard sessionRevision == expectedRevision else { return }
        persistSessionRecord(next, dpopPrivateKey: rawKey)
        keychain.set(rawKey, for: "oauth.dpopKey")
        keychain.set(ATProtoOAuthConfig.clientID, for: "oauth.clientID")
        keychain.set(did, for: "oauth.did")
        keychain.set(pdsURL.absoluteString, for: "oauth.pdsURL")
        keychain.set(tokenEndpoint.absoluteString, for: "oauth.tokenEndpoint")
        keychain.set(tokens.refreshToken, for: "oauth.refreshToken")
        // Persist the access token + expiry so a warm launch can reuse a still-valid token instead
        // of forcing a token-refresh round-trip in restoreSession().
        keychain.set(next.accessToken, for: "oauth.accessToken")
        keychain.set(next.tokenType, for: "oauth.tokenType")
        keychain.set(next.scope ?? "atproto", for: "oauth.scope")
        keychain.set(String(next.expiresAt.timeIntervalSince1970), for: "oauth.expiresAt")
        session = next
        Self.logger.notice("OAuth session established; access token expires in \(Int(next.expiresAt.timeIntervalSinceNow)) seconds")
    }

    private func persistSessionRecord(_ session: AuthSession, dpopPrivateKey: String) {
        guard let data = try? JSONEncoder().encode(
            PersistedSession(session: session, dpopPrivateKey: dpopPrivateKey, clientID: ATProtoOAuthConfig.clientID)
        ) else { return }
        keychain.set(data.base64EncodedString(), for: Self.persistedSessionKey)
    }

    private func clearSession() {
        sessionRevision = UUID()
        refreshTask?.cancel()
        refreshTask = nil
        if session != nil {
            Self.logger.notice("OAuth session cleared")
        }
        session = nil
        keychain.remove("oauth.did")
        keychain.remove("oauth.pdsURL")
        keychain.remove("oauth.tokenEndpoint")
        keychain.remove("oauth.refreshToken")
        keychain.remove("oauth.accessToken")
        keychain.remove("oauth.tokenType")
        keychain.remove("oauth.scope")
        keychain.remove("oauth.expiresAt")
        keychain.remove("oauth.dpopKey")
        keychain.remove(Self.persistedSessionKey)
        keychain.remove("oauth.clientID")
        resetPendingOAuthState()
    }

    static func hasPDSReadStateScopes(_ rawScope: String?) -> Bool {
        hasReadStateActions(rawScope, collection: "app.thesocialwire.readState", required: ["create", "update"])
            && hasReadStateActions(rawScope, collection: "app.thesocialwire.readStateChunk", required: ["create", "update"])
    }

    /// Cleanup remains optional; lacking delete must not block normal history writes.
    static func hasPDSReadStateCleanupScopes(_ rawScope: String?) -> Bool {
        hasPDSReadStateScopes(rawScope)
            && hasReadStateActions(rawScope, collection: "app.thesocialwire.readStateChunk", required: ["delete"])
    }

    private static func hasReadStateActions(_ rawScope: String?, collection: String, required: Set<String>) -> Bool {
        guard let rawScope else { return false }
        let prefix = "repo:\(collection)?"
        var actions = Set<String>()
        for token in rawScope.split(whereSeparator: { $0.isWhitespace }) where token.hasPrefix(prefix) {
            let parameters = token.dropFirst(prefix.count).split(separator: "&")
            // Unknown constraints cannot be treated as an unrestricted permission.
            guard !parameters.isEmpty, parameters.allSatisfy({ $0.hasPrefix("action=") }) else { continue }
            actions.formUnion(parameters.map { String($0.dropFirst("action=".count)) })
        }
        return required.isSubset(of: actions)
    }

    static func hasRequiredFeatureScopes(_ rawScope: String?) -> Bool {
        guard let rawScope else { return false }
        let granted = Set(rawScope.split(whereSeparator: { $0.isWhitespace }).map(String.init))
        return grants(granted.joined(separator: " "), contain: requiredFeatureScopes)
    }

    private func resetPendingOAuthState() {
        pkceVerifier = nil
        pendingDID = nil
        pendingPDSURL = nil
        pendingTokenEndpoint = nil
        pendingAuthorizationIssuer = nil
        pendingOAuthState = nil
        pendingSessionRevision = nil
    }

    static func generateCodeVerifier() -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        return Data(bytes).base64URLEncodedString()
    }

    static func codeChallenge(from verifier: String) -> String {
        Data(SHA256.hash(data: Data(verifier.utf8))).base64URLEncodedString()
    }

    private static func formEncode(_ value: String) -> String {
        var allowed = CharacterSet.urlQueryAllowed
        allowed.remove(charactersIn: "&+=?")
        return value.addingPercentEncoding(withAllowedCharacters: allowed) ?? value
    }
}
