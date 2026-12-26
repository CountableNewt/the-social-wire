import AuthenticationServices
import Foundation
import Testing
@testable import SocialWire

@Suite("ATProtoOAuthService")
@MainActor
struct ATProtoOAuthServiceTests {
    @Test("Authorization server discovery accepts only a single HTTPS origin")
    func issuerValidation() throws {
        #expect(try ATProtoOAuthService.validatedIssuerURL(["https://issuer.example:8443"]).absoluteString == "https://issuer.example:8443")
        for issuers in [[], ["https://one.example", "https://two.example"],
                        ["http://issuer.example"], ["https://user@issuer.example"],
                        ["https://issuer.example/"], ["https://issuer.example/path"],
                        ["https://issuer.example?x=1"], ["https://issuer.example#fragment"],
                        ["https://issuer.example:443"]] {
            #expect(throws: (any Error).self) {
                try ATProtoOAuthService.validatedIssuerURL(issuers)
            }
        }
    }

    @Test("Callbacks require unique parameters, the expected redirect, state and issuer")
    func callbackValidation() throws {
        func callback(_ query: [URLQueryItem]) -> URLComponents {
            var components = URLComponents(string: ATProtoOAuthConfig.redirectURI)!
            components.queryItems = query
            return components
        }
        let valid = [
            URLQueryItem(name: "state", value: "state"),
            URLQueryItem(name: "iss", value: "https://issuer.example"),
            URLQueryItem(name: "code", value: "code"),
        ]
        #expect(try ATProtoOAuthService.validatedCallbackParameters(
            callback(valid), expectedState: "state", expectedIssuer: "https://issuer.example"
        )["code"] == "code")
        for invalid in [
            Array(valid.dropFirst()),
            [valid[0], valid[2]],
            valid + [valid[1]],
            [valid[0], URLQueryItem(name: "iss", value: "https://other.example"), valid[2]],
            [URLQueryItem(name: "state", value: "wrong"), valid[1], valid[2]],
        ] {
            #expect(throws: (any Error).self) {
                try ATProtoOAuthService.validatedCallbackParameters(
                    callback(invalid), expectedState: "state", expectedIssuer: "https://issuer.example"
                )
            }
        }
        var wrongPath = callback(valid)
        wrongPath.path = "/other"
        #expect(throws: (any Error).self) {
            try ATProtoOAuthService.validatedCallbackParameters(
                wrongPath, expectedState: "state", expectedIssuer: "https://issuer.example"
            )
        }
    }

    @Test("Initial tokens must explicitly grant atproto")
    func initialScopeValidation() throws {
        try ATProtoOAuthService.validateInitialScope("atproto repo:example.record?action=create")
        try ATProtoOAuthService.validateInitialScope("atproto")
        for invalid: String? in [nil, "", "repo:example.record?action=create", "atproto-other"] {
            #expect(throws: (any Error).self) {
                try ATProtoOAuthService.validateInitialScope(invalid)
            }
        }
    }

    @Test("Space OAuth scopes follow explicit PDS capability without downgrading on outages")
    func personalSpaceCapabilityConsent() throws {
        let grant = "space:app.thesocialwire.personal?manage=create"
        let latrGrant = "space:link.latr.personal?manage=create&collection=community.lexicon.bookmarks.bookmark&collection=link.latr.bookmarks.metadata&collection=link.latr.actor.preferences"
        #expect(ATProtoOAuthService.scopes.split(separator: " ").contains(Substring(latrGrant)))
        let requested = "atproto \(grant) \(latrGrant) repo:app.thesocialwire.preferences?action=update"
        #expect(ATProtoOAuthService.personalSpaceAwareScopes(requested, supported: true) == requested)
        #expect(ATProtoOAuthService.personalSpaceAwareScopes(requested, supported: false) == "atproto repo:app.thesocialwire.preferences?action=update")
        #expect(try ATProtoOAuthService.personalSpaceCapability(status: 501, data: Data(#"{"error":"MethodNotImplemented"}"#.utf8)) == false)
        #expect(try ATProtoOAuthService.personalSpaceCapability(status: 401, data: Data(#"{"error":"AuthMissing"}"#.utf8)) == nil)
        #expect(try ATProtoOAuthService.personalSpaceCapability(status: 200, data: Data(#"{"spaces":[]}"#.utf8)) == true)
        #expect(try ATProtoOAuthService.personalSpaceCapability(status: 400, data: Data(#"{"error":"InvalidRequest","message":"Invalid com.atproto.space.getSpace params: Missing required key 'space'"}"#.utf8), validatingGetSpace: true) == true)
        #expect(try ATProtoOAuthService.personalSpaceCapability(status: 404, data: Data(#"{"error":"InvalidRequest","message":"Unknown handler"}"#.utf8), validatingGetSpace: true) == false)
        for status in [404, 500, 302] {
            #expect(throws: (any Error).self) {
                try ATProtoOAuthService.personalSpaceCapability(status: status, data: Data(#"{"error":"UnknownError"}"#.utf8))
            }
        }
    }

    @Test("Sign-in requests active native scopes supported by the selected account’s PDS")
    func sharedSignInScopeRequest() {
        let catalog = Set(ATProtoOAuthService.scopes.split(separator: " "))
        for supported in [true, false] {
            let scopes = ATProtoOAuthService.personalSpaceAwareScopes(ATProtoOAuthService.scopes, supported: supported)
            let request = ATProtoOAuthService.parRequestFields(codeChallenge: "challenge", state: "state", loginHint: "did:plc:brand", requestedScopes: scopes)
            #expect(Set((request["scope"] ?? "").split(separator: " ")) == (supported ? catalog : catalog.filter { !$0.hasPrefix("space:") }))
        }
    }

    @Test("Materialized delegate Space grants must cover each scheduling collection for the linked actor")
    func privateSchedulingGrants() {
        let did = "did:plc:brand"
        let required: Set<String> = [PersonalSpaceClient.scope, PersonalSpaceClient.schedulingScope, PersonalSpaceClient.migrationScope]
        let fields = PersonalSpaceClient.declaredCollections.sorted().map { "collection=" + $0 }
        let materialized = "space:app.thesocialwire.personal?authority=did%3Aplc%3Abrand&manage=create&action=update&action=create&action=read&action=delete&" + fields.joined(separator: "&")
        #expect(OAuthScopePermissions.grants(materialized, contain: required, actorDID: did))
        #expect(!OAuthScopePermissions.grants(materialized, contain: required, actorDID: "did:plc:other"))
        #expect(!OAuthScopePermissions.grants(materialized.replacingOccurrences(of: "&collection=at.skej.schedule", with: ""), contain: required, actorDID: did))
        #expect(!OAuthScopePermissions.grants(materialized.replacingOccurrences(of: "&action=create", with: ""), contain: required, actorDID: did))
        #expect(!OAuthScopePermissions.grants(materialized.replacingOccurrences(of: "&collection=com.thesocialwire.entryReadState", with: ""), contain: required, actorDID: did))
        #expect(!OAuthScopePermissions.grants([PersonalSpaceClient.scope, PersonalSpaceClient.schedulingScope].joined(separator: " "), contain: required, actorDID: did))
        #expect(!OAuthScopePermissions.grants(PersonalSpaceClient.scope, contain: required, actorDID: did))
        #expect(OAuthScopePermissions.grants(ATProtoOAuthService.scopes, contain: required, actorDID: did))
    }

    @Test("L@tr bundle grants canonical metadata only and legacy deletes remain explicit")
    func latrBundleIsBoundedToMetadata() {
        let bundle = "atproto include:link.latr.authFull"
        let canonical = "repo:community.lexicon.bookmarks.bookmark?action=create&action=update&action=delete"
        #expect(!ATProtoOAuthService.grants(bundle, contain: [canonical]))
        let foreground = Set(ATProtoOAuthService.scopes.split(separator: " ").map(String.init))
        #expect(foreground.contains(canonical))
        for collection in ["link.latr.saved.item", "link.latr.saved.external", "com.latr.saved.item", "com.latr.saved.external"] {
            #expect(foreground.contains("repo:\(collection)?action=delete"))
            #expect(!foreground.contains(where: { $0.hasPrefix("repo:\(collection)?") && ($0.contains("action=create") || $0.contains("action=update")) }))
        }
        #expect(ATProtoOAuthService.grants(ATProtoOAuthService.scopes, contain: [canonical]))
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

    @Test("Missing grants fail locally without replacing the signed-in session")
    func missingPermissionsPreserveSession() async throws {
        let store = OAuthTestSessionStore()
        let auth = ATProtoOAuthService(keychain: store)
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
        #expect(throws: (any Error).self) {
            try auth.requireScopes(["repo:network.cosmik.connection?action=delete"])
        }
        #expect(auth.session == current)
        #expect(auth.loginIdentity == identity)
        #expect(!auth.reauthorizationRequired)
        #expect(store.string(for: "oauth.session.v2") == persisted)
        try auth.requireScopes(["atproto"])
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

    @Test("Initial consent requests the complete catalog including L@tr content and mutations")
    func fullConsentPolicy() {
        let initial = Set(ATProtoOAuthService.scopes.split(separator: " ").map(String.init))
        if SocialWireAPIEnvironment.podcastsEnabled {
            #expect(initial == Set(ATProtoOAuthService.featureScopeCatalog.split(separator: " ").map(String.init)))
            #expect(initial.contains(PersonalSpaceClient.podcastScope))
        } else {
            #expect(initial == Set(ATProtoOAuthService.removingPodcastPermissions(from: ATProtoOAuthService.featureScopeCatalog).split(separator: " ").map(String.init)))
        }
        #expect(initial.contains("atproto"))
        #expect(initial.contains("repo:network.cosmik.connection?action=create&action=update&action=delete"))
        #expect(!initial.contains("blob:*/*"))
        #expect(!initial.contains("include:app.userinput.authFull"))
        let added: Set<String> = ["repo:network.cosmik.connection?action=delete"]
        #expect(ATProtoOAuthService.grants(ATProtoOAuthService.scopes, contain: initial.union(added)))
        #expect(ATProtoOAuthService.grants("repo:network.cosmik.connection?action=delete&action=update&action=create", contain: added))
        #expect(!ATProtoOAuthService.grants("repo:network.cosmik.connection?action=delete&other=restriction", contain: added))
        let fields = ATProtoOAuthService.parRequestFields(codeChallenge: "ch", state: "st", loginHint: "did:plc:test")
        #expect(fields["scope"] == ATProtoOAuthService.scopes)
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

    @Test("OAuth scopes allow topic and moderation reads on the selected AppView")
    func scopesIncludeViewerModerationRPCs() {
        let audience = "?aud=*"
        let expected = [
            "app.bsky.feed.getTimeline",
            "app.bsky.feed.getFeed",
            "app.bsky.graph.getBlocks",
            "app.bsky.graph.getMutes",
            "app.bsky.graph.getListMutes",
            "app.bsky.graph.getListBlocks",
            "app.bsky.graph.getList",
            "app.bsky.graph.muteActor",
            "app.bsky.graph.unmuteActor",
            "app.bsky.graph.muteThread",
            "app.bsky.graph.unmuteThread",
        ].map { "rpc:\($0)\(audience)" }
        let actual = Set(ATProtoOAuthService.featureScopeCatalog.split(separator: " ").map(String.init))
        #expect(expected.allSatisfy(actual.contains))
        #expect(actual.contains("rpc:app.bsky.actor.getPreferences\(audience)"))
        #expect(actual.contains("rpc:app.bsky.actor.putPreferences\(audience)"))
        #expect(actual.contains("rpc:app.bsky.labeler.getServices\(audience)"))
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
