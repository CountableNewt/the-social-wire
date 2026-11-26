import AuthenticationServices
import Foundation
import Testing
@testable import SocialWire

@Suite("ATProtoOAuthService")
@MainActor
struct ATProtoOAuthServiceTests {
    @Test("L@tr bundle grants canonical metadata only and legacy deletes remain explicit")
    func latrBundleIsBoundedToMetadata() {
        let bundle = "atproto include:link.latr.authFull"
        let canonical = "repo:community.lexicon.bookmarks.bookmark?action=create&action=update&action=delete"
        #expect(!ATProtoOAuthService.grants(bundle, contain: [canonical]))
        let foreground = SocialWireAppModel.readLaterOAuthScopes
        #expect(foreground.contains(canonical))
        for collection in ["link.latr.saved.item", "link.latr.saved.external", "com.latr.saved.item", "com.latr.saved.external"] {
            #expect(foreground.contains("repo:\(collection)?action=delete"))
            #expect(!foreground.contains(where: { $0.hasPrefix("repo:\(collection)?") && ($0.contains("action=create") || $0.contains("action=update")) }))
        }
        #expect(ATProtoOAuthService.grants(ATProtoOAuthService.unionScopes(ATProtoOAuthService.scopes, required: foreground), contain: [canonical]))
        #expect(ATProtoOAuthService.grants(bundle, contain: ["repo:link.latr.bookmarks.metadata?action=create&action=update&action=delete"]))
        for collection in ["link.latr.saved.item", "link.latr.saved.external", "com.latr.saved.item", "com.latr.saved.external"] {
            #expect(!ATProtoOAuthService.grants(bundle, contain: ["repo:\(collection)?action=update"]))
            #expect(!ATProtoOAuthService.grants(bundle, contain: ["repo:\(collection)?action=delete"]))
            #expect(ATProtoOAuthService.grants(bundle + " repo:\(collection)?action=delete", contain: ["repo:\(collection)?action=delete"]))
        }
    }

    @Test("Legacy standard.site social bundle authorizes only its published graph collections")
    func legacyStandardSiteBundle() {
        let legacy = "atproto include:site.standard.authSocial"
        for collection in ["subscription", "recommend"] {
            #expect(ATProtoOAuthService.grants(legacy, contain: ["repo:site.standard.graph.\(collection)?action=create&action=update&action=delete"]))
        }
        #expect(!ATProtoOAuthService.grants(legacy, contain: ["repo:site.standard.document?action=delete"]))
        #expect(!ATProtoOAuthService.grants(legacy, contain: ["repo:site.standard.graph.subscription?action=unknown"]))
    }

    @Test("Permission upgrades reject another account, partial grants and missing subjects before persistence")
    func validatesUpgradeGrant() throws {
        let scopes = ATProtoOAuthService.unionScopes(ATProtoOAuthService.scopes, required: ["repo:network.cosmik.connection?action=delete"])
        try ATProtoOAuthService.validatePermissionGrant(subject: "did:plc:reader", expectedDID: "did:plc:reader", grantedScopes: scopes, requestedScopes: scopes)
        #expect(throws: (any Error).self) { try ATProtoOAuthService.validatePermissionGrant(subject: "did:plc:other", expectedDID: "did:plc:reader", grantedScopes: scopes, requestedScopes: scopes) }
        #expect(throws: (any Error).self) { try ATProtoOAuthService.validatePermissionGrant(subject: nil, expectedDID: "did:plc:reader", grantedScopes: scopes, requestedScopes: scopes) }
        #expect(throws: (any Error).self) { try ATProtoOAuthService.validatePermissionGrant(subject: "did:plc:reader", expectedDID: "did:plc:reader", grantedScopes: "atproto", requestedScopes: scopes) }
    }

    @Test("Cancelled or failed feature consent preserves the signed-in reader and stored credentials")
    func cancelledFeatureUpgradePreservesSession() async throws {
        for cancelled in [true, false] {
            let store = OAuthTestSessionStore()
            var requested = ""
            let auth = ATProtoOAuthService(keychain: store, permissionAuthorization: { did, scopes in
                #expect(did == "did:plc:reader")
                requested = scopes
                if cancelled { throw CancellationError() }
                throw SocialWireError.badResponse("Provider Unavailable")
            })
            let current = AuthSession(did: "did:plc:reader", pdsURL: URL(string: "https://pds.example.test")!,
                tokenEndpoint: URL(string: "https://issuer.example/token")!, accessToken: "existing-access",
                refreshToken: "existing-refresh", tokenType: "DPoP", scope: "atproto", expiresAt: .distantFuture)
            let key = await auth.dpop.exportPrivateKey()
            let sessionObject = try JSONSerialization.jsonObject(with: JSONEncoder().encode(current))
            let encoded = try JSONSerialization.data(withJSONObject: ["session": sessionObject, "dpopPrivateKey": key, "clientID": ATProtoOAuthConfig.clientID])
            store.set(encoded.base64EncodedString(), for: "oauth.session.v2")
            await auth.restoreSession()
            let persisted = store.string(for: "oauth.session.v2")
            let identity = auth.loginIdentity
            do { try await auth.ensureScopes(["repo:network.cosmik.connection?action=delete"]); Issue.record("Expected Consent Failure") }
            catch { #expect(ATProtoOAuthService.isUserCancellation(error) == cancelled) }
            #expect(auth.session == current)
            #expect(auth.loginIdentity == identity)
            #expect(!auth.reauthorizationRequired)
            #expect(store.string(for: "oauth.session.v2") == persisted)
            #expect(ATProtoOAuthService.grants(requested, contain: Set(ATProtoOAuthService.scopes.split(separator: " ").map(String.init))))
            #expect(requested.contains("repo:network.cosmik.connection?action=delete"))
            // Already granted reader work neither prompts nor changes credentials.
            try await auth.ensureScopes(["atproto"])
            #expect(auth.session == current)
        }
    }

    @Test("Refreshing old sessions without a returned scope never infers the new full catalog")
    func missingRefreshScopePreservesActualGrant() async throws {
        for existingScope: String? in ["atproto", nil] {
            let store = OAuthTestSessionStore()
            let auth = ATProtoOAuthService(keychain: store, tokenTransport: { request in
                let data = Data(#"{"access_token":"fresh-access","refresh_token":"fresh-refresh","token_type":"DPoP","expires_in":3600}"#.utf8)
                return (data, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
            })
            let current = AuthSession(did: "did:plc:reader", pdsURL: URL(string: "https://pds.example.test")!,
                tokenEndpoint: URL(string: "https://issuer.example/token")!, accessToken: "existing-access",
                refreshToken: "existing-refresh", tokenType: "DPoP", scope: existingScope, expiresAt: .distantPast)
            let key = await auth.dpop.exportPrivateKey()
            let sessionObject = try JSONSerialization.jsonObject(with: JSONEncoder().encode(current))
            let encoded = try JSONSerialization.data(withJSONObject: ["session": sessionObject, "dpopPrivateKey": key, "clientID": ATProtoOAuthConfig.clientID])
            store.set(encoded.base64EncodedString(), for: "oauth.session.v2")
            await auth.restoreSession()
            #expect(auth.session?.scope == "atproto")
            #expect(!ATProtoOAuthService.grants(auth.session?.scope, contain: ["repo:network.cosmik.connection?action=delete"]))
        }
    }

    @Test("Initial consent requests the complete catalog and upgrades preserve existing grants")
    func fullConsentPolicy() {
        let initial = Set(ATProtoOAuthService.scopes.split(separator: " ").map(String.init))
        #expect(initial == Set(ATProtoOAuthService.featureScopeCatalog.split(separator: " ").map(String.init)))
        #expect(initial.contains("atproto"))
        #expect(initial.contains("repo:network.cosmik.connection?action=create&action=update&action=delete"))
        #expect(!initial.contains("blob:*/*"))
        #expect(!initial.contains("include:app.userinput.authFull"))
        let added: Set<String> = ["repo:network.cosmik.connection?action=delete"]
        let union = ATProtoOAuthService.unionScopes("atproto rpc:app.bsky.actor.getProfile?aud=*", required: initial.union(added))
        #expect(ATProtoOAuthService.grants(union, contain: initial.union(added)))
        #expect(union.contains("rpc:app.bsky.actor.getProfile?aud=*"))
        #expect(ATProtoOAuthService.grants("repo:network.cosmik.connection?action=delete&action=update&action=create", contain: added))
        #expect(!ATProtoOAuthService.grants("repo:network.cosmik.connection?action=delete&other=restriction", contain: added))
        let fields = ATProtoOAuthService.parRequestFields(codeChallenge: "ch", state: "st", loginHint: "did:plc:test")
        #expect(fields["scope"] == ATProtoOAuthService.scopes)
        let upgrade = ATProtoOAuthService.parRequestFields(codeChallenge: "ch", state: "st", loginHint: "did:plc:test", requestedScopes: union)
        #expect(upgrade["scope"] == union)
    }

    @Test("code verifier length within PKCE bounds")
    func codeVerifierLengthWithinPKCEBounds() {
        let verifier = ATProtoOAuthService.generateCodeVerifier()
        #expect(verifier.count >= 43)
        #expect(verifier.count <= 128)
    }

    @Test("PAR request fields include client ID and redirect")
    func parRequestFieldsIncludeClientIdAndRedirect() {
        let fields = ATProtoOAuthService.parRequestFields(
            codeChallenge: "challenge",
            state: "state",
            loginHint: "did:plc:test"
        )
        #expect(fields["client_id"] == ATProtoOAuthConfig.clientID)
        #expect(fields["redirect_uri"] == ATProtoOAuthConfig.redirectURI)
    }

    @Test("Lists request canonical PDS write scopes and require reauthorization for old sessions")
    func listsPermissionScopes() {
        let listScopes: Set<String> = [
            "repo:app.standard-reader.list?action=create&action=delete",
            "repo:app.standard-reader.listSave?action=create&action=update&action=delete",
        ]
        let actual = Set(ATProtoOAuthService.featureScopeCatalog.split(separator: " ").map(String.init))
        #expect(listScopes.isSubset(of: actual))
        #expect(listScopes.isSubset(of: ATProtoOAuthService.requiredFeatureScopes))
        let previous = actual.subtracting(listScopes).joined(separator: " ")
        #expect(!ATProtoOAuthService.hasRequiredFeatureScopes(previous))
    }

    @Test("OAuth scopes include viewer moderation RPCs for the Bluesky AppView")
    func scopesIncludeViewerModerationRPCs() {
        let audience = "?aud=did:web:api.bsky.app%23bsky_appview"
        let expected = [
            "app.bsky.graph.getBlocks",
            "app.bsky.graph.getMutes",
            "app.bsky.graph.getListMutes",
            "app.bsky.graph.getListBlocks",
            "app.bsky.graph.getList",
        ].map { "rpc:\($0)\(audience)" }
        let actual = Set(ATProtoOAuthService.featureScopeCatalog.split(separator: " ").map(String.init))
        #expect(expected.allSatisfy(actual.contains))
        #expect(actual.contains("rpc:app.bsky.actor.getPreferences\(audience)"))
    }

    @Test("Existing scopes restore normally while PDS writes require explicit reauthorization")
    func readStatePermissionsDoNotInvalidateOrdinarySessions() {
        let oldScopes = ATProtoOAuthService.featureScopeCatalog.split(separator: " ")
            .map(String.init).filter { !ATProtoOAuthService.pdsReadStateScopes.contains($0) }
            .joined(separator: " ")
        #expect(ATProtoOAuthService.hasRequiredFeatureScopes(oldScopes))
        #expect(!ATProtoOAuthService.hasPDSReadStateScopes(oldScopes))
        #expect(ATProtoOAuthService.hasPDSReadStateScopes(ATProtoOAuthService.featureScopeCatalog))
        #expect(!ATProtoOAuthService.hasPDSReadStateScopes(nil))
        let createOnlyChunk = ATProtoOAuthService.featureScopeCatalog.replacingOccurrences(
            of: "repo:app.thesocialwire.readStateChunk?action=create&action=update&action=delete",
            with: "repo:app.thesocialwire.readStateChunk?action=create")
        #expect(!ATProtoOAuthService.hasPDSReadStateScopes(createOnlyChunk))
        #expect(ATProtoOAuthService.hasRequiredFeatureScopes(createOnlyChunk))
    }

    @Test("Optional cleanup permission never blocks ordinary PDS history writes")
    func cleanupPermissionIsIndependentOfHistoryWrites() {
        let writeOnly = "repo:app.thesocialwire.readState?action=create&action=update repo:app.thesocialwire.readStateChunk?action=create&action=update"
        #expect(ATProtoOAuthService.hasPDSReadStateScopes(writeOnly))
        #expect(!ATProtoOAuthService.hasPDSReadStateCleanupScopes(writeOnly))
        #expect(ATProtoOAuthService.hasPDSReadStateScopes(ATProtoOAuthService.featureScopeCatalog))
        #expect(ATProtoOAuthService.hasPDSReadStateCleanupScopes(ATProtoOAuthService.featureScopeCatalog))
        #expect(!ATProtoOAuthService.hasPDSReadStateCleanupScopes(nil))
        let reordered = "repo:app.thesocialwire.readState?action=update&action=create repo:app.thesocialwire.readStateChunk?action=delete&action=update&action=create"
        #expect(ATProtoOAuthService.hasPDSReadStateScopes(reordered))
        #expect(ATProtoOAuthService.hasPDSReadStateCleanupScopes(reordered))
        #expect(!ATProtoOAuthService.hasPDSReadStateScopes(writeOnly + "&unknownConstraint=other"))
    }

    @Test("universal Apple scopes declare parity action permissions")
    func universalParityScopes() {
        let actual = Set(ATProtoOAuthService.featureScopeCatalog.split(separator: " ").map(String.init))
        #expect(ATProtoOAuthService.requiredFeatureScopes.isSubset(of: actual))
        #expect(ATProtoOAuthService.hasRequiredFeatureScopes(ATProtoOAuthService.featureScopeCatalog))
        #expect(!ATProtoOAuthService.hasRequiredFeatureScopes("atproto"))
        #expect(!ATProtoOAuthService.hasRequiredFeatureScopes(nil))
    }

    @Test("browser cancellation is recognized without hiding other OAuth failures")
    func recognizesBrowserCancellation() {
        let cancellation = NSError(
            domain: ASWebAuthenticationSessionError.errorDomain,
            code: ASWebAuthenticationSessionError.Code.canceledLogin.rawValue
        )
        let failure = NSError(
            domain: ASWebAuthenticationSessionError.errorDomain,
            code: ASWebAuthenticationSessionError.Code.presentationContextNotProvided.rawValue
        )
        let requestCancellation = NSError(
            domain: NSURLErrorDomain,
            code: NSURLErrorCancelled
        )
        let wrappedCancellation = NSError(
            domain: "OAuthWrapper",
            code: 1,
            userInfo: [NSUnderlyingErrorKey: requestCancellation]
        )

        #expect(ATProtoOAuthService.isUserCancellation(cancellation))
        #expect(ATProtoOAuthService.isUserCancellation(CancellationError()))
        #expect(ATProtoOAuthService.isUserCancellation(requestCancellation))
        #expect(ATProtoOAuthService.isUserCancellation(wrappedCancellation))
        #expect(!ATProtoOAuthService.isUserCancellation(failure))
        #expect(ATProtoOAuthService.isOAuthCancellation(code: "access_denied", description: "Cancelled"))
        #expect(ATProtoOAuthService.isOAuthCancellation(code: "cancelled", description: nil))
        #expect(!ATProtoOAuthService.isOAuthCancellation(code: "server_error", description: "Try again"))
    }
}
