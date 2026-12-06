/// Publisher document labels use their own settings, separate from Bluesky labelers.
enum ArticleLabelVisibility: String, CaseIterable, Sendable {
    case show
    case warn
    case hide

    var title: String {
        switch self {
        case .show: "Show"
        case .warn: "Warn"
        case .hide: "Hide"
        }
    }

    static func preference(for label: String, preferences: [String: String]?) -> Self {
        if let raw = preferences?[label], let value = Self(rawValue: raw) { return value }
        return label == "sexual" ? .warn : .show
    }

    static func decision(labels: [String]?, preferences: [String: String]?) -> Self {
        let values = (labels ?? []).filter { $0 == "sexual" || $0 == "ai-generated" }
            .map { preference(for: $0, preferences: preferences) }
        if values.contains(.hide) { return .hide }
        return values.contains(.warn) ? .warn : .show
    }
}
