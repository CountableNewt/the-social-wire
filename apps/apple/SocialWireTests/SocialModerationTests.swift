import Foundation
import Testing
@testable import SocialWire

@Suite("Social label moderation")
struct SocialModerationTests {
    private let labeler = "did:plc:labeler"
    private let author = "did:plc:author"

    private func snapshot(_ preferences: [[String: Any]] = [], adult: Bool = true) throws -> SocialModerationSnapshot {
        let prefs = preferences + [["$type": "app.bsky.actor.defs#adultContentPref", "enabled": adult]]
        let definitions: [String: Any] = ["views": [[
            "creator": ["did": labeler],
            "policies": ["labelValueDefinitions": [
                ["identifier": "spoiler", "defaultSetting": "warn"],
                ["identifier": "badge", "defaultSetting": "warn", "blurs": "none"],
            ]],
        ]]]
        return try SocialModerationSnapshot(
            preferencesData: JSONSerialization.data(withJSONObject: ["preferences": prefs]),
            activeLabelers: [labeler],
            labelerData: [JSONSerialization.data(withJSONObject: definitions)]
        )
    }

    private func preference(_ value: String, label: String = "spoiler", source: String? = nil) -> [String: Any] {
        var result: [String: Any] = ["$type": "app.bsky.actor.defs#contentLabelPref", "label": label, "visibility": value]
        if let source { result["labelerDid"] = source }
        return result
    }

    private actor RequestCounter {
        private(set) var active = 0
        private(set) var maximum = 0
        func begin() { active += 1; maximum = max(maximum, active) }
        func end() { active -= 1 }
    }

    @Test("Loads labeler policies concurrently while preserving their order")
    func concurrentLabelerPolicies() async throws {
        let counter = RequestCounter()
        let dids = ["did:plc:first", "did:plc:second", "did:plc:third"]
        let values = try await SocialModerationStore.loadDefinitions(dids: dids) { _, query in
            await counter.begin()
            try await Task.sleep(for: .milliseconds(40))
            await counter.end()
            return Data((query["dids"] ?? "").utf8)
        }
        #expect(values.map { String(decoding: $0, as: UTF8.self) } == dids)
        #expect(await counter.maximum > 1)
    }

    @Test("A failed labeler lookup fails the moderation load")
    func failedLabelerPolicy() async {
        await #expect(throws: (any Error).self) {
            try await SocialModerationStore.loadDefinitions(dids: ["did:plc:first", "did:plc:second"]) { _, query in
                if query["dids"] == "did:plc:second" { throw URLError(.timedOut) }
                return Data()
            }
        }
    }

    @Test("Scoped label preference wins over global preference")
    func scopedPreference() throws {
        let policy = try snapshot([preference("hide"), preference("ignore", source: labeler)])
        #expect(policy.decision(labels: [.init(source: labeler, value: "spoiler")], authorDID: author) == .show)
    }

    @Test("Warn and Hide remain distinct")
    func warningAndHide() throws {
        let label = SocialModerationSnapshot.Label(source: labeler, value: "spoiler")
        #expect(try snapshot().decision(labels: [label], authorDID: author) == .warn)
        #expect(try snapshot([preference("hide")]).decision(labels: [label], authorDID: author) == .hide)
    }

    @MainActor
    @Test("Label search preserves selections and indexed preference precedence")
    func labelSearch() throws {
        let model = LabelerModerationModel()
        model.labels = [
            .init(id: "badge", name: "Café", description: "A coffee shop", defaultVisibility: "warn", style: .badge),
            .init(id: "spoiler", name: "Plot", description: nil, defaultVisibility: "ignore", style: .warning),
        ]
        let items = [
            preference("ignore", label: "badge", source: labeler),
            preference("hide", label: "badge", source: labeler),
            preference("warn", label: "badge"),
            preference("warn", source: author),
        ]
        try model.parsePreferences(data: JSONSerialization.data(withJSONObject: ["preferences": items]), labelerDID: labeler)
        for query in [" CAFE ", "BADGE", "coffee"] {
            #expect(model.filteredLabels(query).map(\.id) == ["badge"])
        }
        #expect(model.filteredLabels("  ") == model.labels)
        #expect(model.filteredLabels("missing").isEmpty)
        #expect(model.visibility == ["badge": "hide", "spoiler": "ignore"])
    }

    @MainActor
    @Test("Only associated labelers expose labeler settings")
    func labelerProfile() throws {
        let actor = #"{"did":"did:plc:test","handle":"test.example","associated":{"labeler":true}}"#
        let ordinary = #"{"did":"did:plc:test","handle":"test.example"}"#
        #expect(try JSONDecoder().decode(ProfileModel.Profile.self, from: Data(actor.utf8)).isLabeler)
        #expect(try !JSONDecoder().decode(ProfileModel.Profile.self, from: Data(ordinary.utf8)).isLabeler)
    }

    @Test("Label choices follow blur and severity while keeping wire values")
    func labelChoices() {
        typealias Style = SocialModerationSnapshot.LabelStyle
        let silent = Style(identifier: "silent", definition: ["blurs": "none", "severity": "none"])
        #expect(silent.warnTitle == nil)
        #expect(silent.selection(for: "warn") == "ignore")
        #expect(silent.selection(for: "hide") == "hide")
        #expect(Style(identifier: "badge", definition: ["blurs": "none", "severity": "inform"]).warnTitle == "Show Badge")
        #expect(Style(identifier: "alert", definition: ["blurs": "none", "severity": "alert"]).warnTitle == "Warn")
        #expect(Style(identifier: "blur", definition: ["blurs": "media", "severity": "inform"]).warnTitle == "Warn")
        #expect(Style(identifier: "porn", definition: [:]).offTitle == "Show")
        #expect(silent.offTitle == "Off")
    }

    @Test("Scoped Off suppresses the badge without hiding the post")
    func badgeVisibility() throws {
        #expect(try snapshot().showsBadge(source: labeler, value: "badge"))
        let policy = try snapshot([preference("ignore", label: "badge", source: labeler)])
        #expect(!policy.showsBadge(source: labeler, value: "badge"))
    }

    @Test("Badge labels never create warnings, while explicit hide still hides")
    func badgeLabels() throws {
        let label = SocialModerationSnapshot.Label(source: labeler, value: "badge")
        #expect(try snapshot().decision(labels: [label], authorDID: author) == .show)
        #expect(try snapshot([preference("ignore", label: "badge")]).decision(labels: [label], authorDID: author) == .show)
        #expect(try snapshot([preference("hide", label: "badge")]).decision(labels: [label], authorDID: author) == .hide)
    }

    @Test("Warning reasons include only effective labels")
    func warningReasons() throws {
        let policy = try snapshot()
        let labels: [SocialModerationSnapshot.Label] = [
            .init(source: labeler, value: "spoiler"),
            .init(source: labeler, value: "spoiler"),
            .init(source: labeler, value: "badge"),
            .init(source: "did:plc:stranger", value: "spoiler"),
            .init(source: labeler, value: "sexual"),
            .init(source: labeler, value: "sexual", negated: true)
        ]
        #expect(policy.warningLabels(labels, authorDID: author).map(\.value) == ["spoiler"])
        let ignored = try snapshot([preference("ignore")])
        #expect(ignored.warningLabels(labels, authorDID: author).isEmpty)
    }

    @Test("Adult-disabled restrictions cannot be revealed or overridden")
    func adultRestriction() throws {
        let policy = try snapshot([preference("ignore", label: "sexual")], adult: false)
        #expect(policy.decision(labels: [.init(source: author, value: "sexual")], authorDID: author) == .hide)
    }

    @Test("Hard labels ignore user overrides and cannot be self applied")
    func hardLabels() throws {
        let policy = try snapshot([preference("ignore", label: "!hide")])
        #expect(policy.decision(labels: [.init(source: labeler, value: "!hide")], authorDID: author) == .hide)
        #expect(policy.decision(labels: [.init(source: author, value: "!hide")], authorDID: author) == .show)
        #expect(policy.decision(labels: [.init(source: labeler, value: "!warn")], authorDID: author) == .warn)
    }

    @Test("Unsubscribed labelers and unsupported self labels have no effect")
    func untrustedLabels() throws {
        let policy = try snapshot()
        #expect(policy.decision(labels: [.init(source: "did:plc:stranger", value: "!hide")], authorDID: author) == .show)
        #expect(policy.decision(labels: [.init(source: author, value: "spoiler")], authorDID: author) == .show)
    }

    @Test("Negations cancel only labels from the same source")
    func negations() throws {
        let policy = try snapshot()
        #expect(policy.decision(labels: [.init(source: labeler, value: "!hide"), .init(source: labeler, value: "!hide", negated: true)], authorDID: author) == .show)
        #expect(policy.decision(labels: [.init(source: labeler, value: "!hide"), .init(source: author, value: "!hide", negated: true)], authorDID: author) == .hide)
    }

    @Test("Authenticated viewers ignore unauthenticated restrictions")
    func authenticated() throws {
        #expect(try snapshot().decision(labels: [.init(source: labeler, value: "!no-unauthenticated")], authorDID: author) == .show)
    }

    @Test("Unavailable labelers do not silently weaken moderation")
    func unavailableLabeler() throws {
        #expect(throws: (any Error).self) {
            try SocialModerationSnapshot(preferencesData: Data(#"{"preferences":[]}"#.utf8), activeLabelers: [labeler], labelerData: [])
        }
    }
    @Test("Quoted post labels survive narrow feed decoding and clear after revocation")
    @MainActor
    func quoteEnvelopeLabels() {
        let store = PostManagementStore()
        let uri = "at://did:plc:author/app.bsky.feed.post/quote"
        store.ingest(Data(#"{"embed":{"record":{"uri":"at://did:plc:author/app.bsky.feed.post/quote","author":{"did":"did:plc:author","handle":"author.test"},"labels":[{"src":"did:plc:labeler","val":"!hide"}]}}}"#.utf8))
        #expect(store.moderationLabels[uri]?.first?.value == "!hide")
        store.ingest(Data(#"{"uri":"at://did:plc:author/app.bsky.feed.post/quote","author":{"did":"did:plc:author","handle":"author.test"}}"#.utf8))
        #expect(store.moderationLabels[uri]?.isEmpty == true)
    }

    @Test("Native labeler changes update shared Bluesky subscriptions and retain required moderation")
    @MainActor
    func sharedSubscriptions() async throws {
        let store = OAuthTestSessionStore()
        let auth = ATProtoOAuthService(keychain: store)
        let session = AuthSession(did: "did:plc:viewer", pdsURL: URL(string: "https://pds.example.test")!,
            tokenEndpoint: URL(string: "https://issuer.example/token")!, accessToken: "access", refreshToken: "refresh",
            tokenType: "DPoP", scope: ATProtoOAuthService.scopes, expiresAt: .distantFuture)
        let stored: [String: Any] = ["session": try JSONSerialization.jsonObject(with: JSONEncoder().encode(session)),
            "dpopPrivateKey": Data(repeating: 1, count: 32).base64EncodedString(), "clientID": ATProtoOAuthConfig.clientID]
        store.set(try JSONSerialization.data(withJSONObject: stored).base64EncodedString(), for: "oauth.session.v2")
        await auth.restoreSession()
        defer { auth.signOut() }
        let transport = OAuthTestTransport([
            .init(status: 200, body: #"{"preferences":[{"$type":"app.bsky.actor.defs#adultContentPref","enabled":true},{"$type":"app.bsky.actor.defs#labelersPref","labelers":[{"did":"did:plc:old"}]}]}"#),
            .init(status: 200, body: "{}"),
            .init(status: 200, body: #"{"preferences":[{"$type":"app.bsky.actor.defs#labelersPref","labelers":[{"did":"did:plc:new"}]}]}"#),
        ])
        let xrpc = XRPCClient(auth: auth, resolver: ATProtoResolver(), transport: { try await transport.send($0) })
        let services = SocialServicesFactory.make(xrpc: xrpc, viewerDID: session.did, articleEmbed: { _ in nil }) { _ in nil }
        try await services.updateLabelerConfiguration(false, ["did:plc:new"])
        #expect(try await services.activeLabelerDIDs() == [AppServices.requiredLabelerDID, "did:plc:new"])
        let requests = await transport.recordedRequests()
        #expect(requests[1].url?.path == "/xrpc/app.bsky.actor.putPreferences")
        let body = try JSONDecoder().decode([String: JSONValue].self, from: try #require(requests[1].httpBody))
        let preferences = try #require(body["preferences"]?.array)
        #expect(preferences.contains { $0.object?["$type"]?.string == "app.bsky.actor.defs#adultContentPref" && $0.object?["enabled"] == .bool(true) })
    }

}
