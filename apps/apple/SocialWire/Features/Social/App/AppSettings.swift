import SwiftData

@Model
final class AppSettings {
    var videoPlaybackPolicyRawValue: String = VideoPlaybackPolicy.tapToPlay.rawValue
    var key: String = "app-settings"
    var stockChartStyleRawValue: String = StockChartStyle.line.rawValue
    var themeColorRawValue: String = AppThemeColor.blue.rawValue
    var requiresAltText: Bool = false
    var allowsComposerAltTextGeneration: Bool = true
    var allowsViewerAltTextGeneration: Bool = true
    var verifierColors: [String: String] = [:]
    var trustedVerifierDIDs: [String] = []
    var includesBlueskyVerification: Bool = true
    var verifiesJerry: Bool = true
    var contentProviderProxy: String = ContentProviderPreferences.blueskyProxy
    var includesBlueskyModeration: Bool = true
    var additionalLabelerDIDs: [String] = []
    var savedFeedPosts: Bool = true

    init(
        themeColor: AppThemeColor = .blue,
        requiresAltText: Bool = false,
        allowsComposerAltTextGeneration: Bool = true,
        allowsViewerAltTextGeneration: Bool = true,
        trustedVerifierDIDs: [String] = [],
        includesBlueskyVerification: Bool = true,
        verifiesJerry: Bool = true,
        contentProviderProxy: String = ContentProviderPreferences.blueskyProxy,
        includesBlueskyModeration: Bool = true,
        additionalLabelerDIDs: [String] = []
    ) {
        key = "app-settings"
        themeColorRawValue = themeColor.rawValue
        self.requiresAltText = requiresAltText
        self.allowsComposerAltTextGeneration = allowsComposerAltTextGeneration
        self.allowsViewerAltTextGeneration = allowsViewerAltTextGeneration
        self.trustedVerifierDIDs = trustedVerifierDIDs
        self.includesBlueskyVerification = includesBlueskyVerification
        self.verifiesJerry = verifiesJerry
        self.contentProviderProxy = contentProviderProxy
        self.includesBlueskyModeration = includesBlueskyModeration
        self.additionalLabelerDIDs = additionalLabelerDIDs
    }

    var videoPlaybackPolicy: VideoPlaybackPolicy {
        get { VideoPlaybackPolicy(rawValue: videoPlaybackPolicyRawValue) ?? .tapToPlay }
        set { videoPlaybackPolicyRawValue = newValue.rawValue }
    }

    var themeColor: AppThemeColor {
        get { AppThemeColor(rawValue: themeColorRawValue) ?? .blue }
        set { themeColorRawValue = newValue.rawValue }
    }

    var stockChartStyle: StockChartStyle {
        get { StockChartStyle(rawValue: stockChartStyleRawValue) ?? .line }
        set { stockChartStyleRawValue = newValue.rawValue }
    }

    var usesBlueskyContentProvider: Bool {
        contentProviderProxy == ContentProviderPreferences.blueskyProxy
    }

    var canDisableBlueskyVerification: Bool {
        !usesBlueskyContentProvider
    }
}

extension AppSettings {
    private static func validDIDs(_ values: [String]) -> [String] {
        var seen = Set<String>()
        return values.filter {
            $0.wholeMatch(of: /did:(?:plc:[a-z2-7]{24}|web:[^\s\/?#]+)/) != nil && seen.insert($0).inserted
        }
    }

    var portableValues: [String: JSONValue] {
        let trusted = Self.validDIDs(trustedVerifierDIDs)
        let colors = verifierColors.filter { ($0.key == "bluesky" || trusted.contains($0.key)) && AppThemeColor.badgeColor($0.value) != nil }
        var verification: [String: JSONValue] = [
            "includesBlueskyVerification": .bool(includesBlueskyVerification),
            "trustedVerifierDIDs": .array(trusted.map(JSONValue.string))
        ]
        if !verifiesJerry { verification["verifiesJerry"] = .bool(false) }
        if !colors.isEmpty { verification["verifierColors"] = .object(colors.mapValues(JSONValue.string)) }
        return [
            "savedFeedPosts": .bool(savedFeedPosts),
            "verification": .object(verification),
            "socialSettings": .object([
                "videoPlaybackPolicy": .string(videoPlaybackPolicy.rawValue),
                "stockChartStyle": .string(stockChartStyle.rawValue),
                "themeColor": .string(themeColor.rawValue),
                "requiresAltText": .bool(requiresAltText),
                "allowsComposerAltTextGeneration": .bool(allowsComposerAltTextGeneration),
                "allowsViewerAltTextGeneration": .bool(allowsViewerAltTextGeneration),
                "contentProviderProxy": .string(contentProviderProxy),
                "includesBlueskyModeration": .bool(includesBlueskyModeration),
                "additionalLabelerDIDs": .array(Self.validDIDs(additionalLabelerDIDs).map(JSONValue.string))
            ])
        ]
    }

    func applyPortableValues(_ record: [String: JSONValue]) {
        if let verification = record["verification"]?.object {
            includesBlueskyVerification = verification["includesBlueskyVerification"] != .bool(false)
            verifiesJerry = verification["verifiesJerry"] != .bool(false)
            trustedVerifierDIDs = Self.validDIDs(verification["trustedVerifierDIDs"]?.array?.compactMap(\.string) ?? [])
            verifierColors = (verification["verifierColors"]?.object ?? [:]).compactMapValues(\.string).filter {
                ($0.key == "bluesky" || trustedVerifierDIDs.contains($0.key)) && AppThemeColor.badgeColor($0.value) != nil
            }
        }
        if case .bool(let value) = record["savedFeedPosts"] { savedFeedPosts = value }
        guard let fields = record["socialSettings"]?.object else { return }
        if let policy = fields["videoPlaybackPolicy"]?.string.flatMap(VideoPlaybackPolicy.init(rawValue:)) { videoPlaybackPolicy = policy }
        if let style = fields["stockChartStyle"]?.string.flatMap(StockChartStyle.init(rawValue:)) { stockChartStyle = style }
        if let color = fields["themeColor"]?.string.flatMap(AppThemeColor.init(rawValue:)) { themeColor = color }
        if case .bool(let value) = fields["requiresAltText"] { requiresAltText = value }
        if case .bool(let value) = fields["allowsComposerAltTextGeneration"] { allowsComposerAltTextGeneration = value }
        if case .bool(let value) = fields["allowsViewerAltTextGeneration"] { allowsViewerAltTextGeneration = value }
        if case .bool(let value) = fields["includesBlueskyModeration"] { includesBlueskyModeration = value }
        if let values = fields["additionalLabelerDIDs"]?.array { additionalLabelerDIDs = Self.validDIDs(values.compactMap(\.string)) }
        if let proxy = fields["contentProviderProxy"]?.string,
           [ContentProviderPreferences.blueskyProxy, ContentProviderPreferences.blackskyProxy].contains(proxy) {
            contentProviderProxy = proxy
        }
    }
}
