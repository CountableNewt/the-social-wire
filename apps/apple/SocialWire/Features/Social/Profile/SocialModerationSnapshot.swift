import Foundation

/// Shared label policy for timeline posts, thread posts, and embedded quotes.
struct SocialModerationSnapshot: Sendable {
    struct Label: Sendable {
        let source: String
        let value: String
        var negated = false
    }

    enum LabelStyle: Sendable {
        case builtin, warning, badge, silent

        init(identifier: String, definition: [String: Any]) {
            if SocialModerationSnapshot.builtins[identifier] != nil {
                self = .builtin
            } else if definition["blurs"] as? String != "none" {
                self = .warning
            } else {
                switch definition["severity"] as? String {
                case "alert": self = .warning
                case "none": self = .silent
                default: self = .badge
                }
            }
        }

        var offTitle: String { self == .builtin ? "Show" : "Off" }

        var warnTitle: String? {
            switch self {
            case .badge: "Show Badge"
            case .silent: nil
            case .warning, .builtin: "Warn"
            }
        }

        func selection(for value: String) -> String {
            self == .silent && value == "warn" ? "ignore" : value
        }
    }

    private struct Definition: Sendable {
        let visibility: SocialModerationDecision
        var adult = false
        var configurable = true
        var allowsSelf = false
        var style: LabelStyle = .builtin
    }

    private let activeLabelers: Set<String>
    private let adultContentEnabled: Bool
    private var global: [String: SocialModerationDecision] = [:]
    private var scoped: [String: [String: SocialModerationDecision]] = [:]
    private var definitions: [String: [String: Definition]] = [:]

    init(preferencesData: Data, activeLabelers: [String], labelerData: [Data]) throws {
        self.activeLabelers = Set(activeLabelers)
        let root = try JSONSerialization.jsonObject(with: preferencesData) as? [String: Any]
        guard let preferences = root?["preferences"] as? [[String: Any]] else {
            throw CocoaError(.coderReadCorrupt)
        }
        adultContentEnabled = preferences.last {
            $0["$type"] as? String == "app.bsky.actor.defs#adultContentPref"
        }?["enabled"] as? Bool ?? false
        for preference in preferences where preference["$type"] as? String == "app.bsky.actor.defs#contentLabelPref" {
            guard let label = preference["label"] as? String,
                  let value = Self.visibility(preference["visibility"] as? String) else { continue }
            if let did = preference["labelerDid"] as? String {
                scoped[did, default: [:]][label] = value
            } else {
                global[label] = value
            }
        }
        for data in labelerData {
            let root = try JSONSerialization.jsonObject(with: data) as? [String: Any]
            for view in root?["views"] as? [[String: Any]] ?? [] {
                guard let creator = view["creator"] as? [String: Any],
                      let did = creator["did"] as? String else { continue }
                let policies = view["policies"] as? [String: Any]
                var values: [String: Definition] = [:]
                for item in policies?["labelValueDefinitions"] as? [[String: Any]] ?? [] {
                    guard let identifier = item["identifier"] as? String,
                          !identifier.hasPrefix("!") else { continue }
                    values[identifier] = Definition(
                        visibility: Self.visibility(item["defaultSetting"] as? String) ?? .warn,
                        adult: item["adultOnly"] as? Bool ?? false,
                        style: LabelStyle(identifier: identifier, definition: item)
                    )
                }
                definitions[did] = values
            }
        }
        // An unavailable subscribed labeler must not silently remove its protections.
        guard self.activeLabelers.isSubset(of: Set(definitions.keys)) else {
            throw CocoaError(.coderReadCorrupt)
        }
    }

    func decision(labels: [Label], authorDID: String) -> SocialModerationDecision {
        var result = SocialModerationDecision.show
        let negated = Set(labels.filter(\.negated).map { $0.source + ":" + $0.value })
        for label in labels where !label.negated {
            guard !negated.contains(label.source + ":" + label.value) else { continue }
            let isSelf = label.source == authorDID
            guard isSelf || activeLabelers.contains(label.source),
                  label.value != "!no-unauthenticated",
                  let definition = Self.builtins[label.value] ?? definitions[label.source]?[label.value],
                  !isSelf || definition.allowsSelf else { continue }
            let visibility: SocialModerationDecision
            if !definition.configurable {
                visibility = definition.visibility
            } else if definition.adult && !adultContentEnabled {
                visibility = .hide
            } else {
                visibility = scoped[label.source]?[label.value] ?? global[label.value] ?? definition.visibility
            }
            let badgeOnly = definition.style == .badge || definition.style == .silent
            result = max(result, badgeOnly && visibility == .warn ? .show : visibility)
        }
        return result
    }

    func isSubscribed(to labelerDID: String) -> Bool {
        activeLabelers.contains(labelerDID)
    }

    func showsBadge(source: String, value: String) -> Bool {
        guard let definition = definitions[source]?[value] else { return true }
        let visibility = scoped[source]?[value] ?? global[value] ?? definition.visibility
        return definition.style != .silent && visibility == .warn && (!definition.adult || adultContentEnabled)
    }

    /// Return only active labels that actually caused a warning, respecting negations.
    func warningLabels(_ labels: [Label], authorDID: String) -> [Label] {
        let negated = Set(labels.filter(\.negated).map { $0.source + ":" + $0.value })
        var seen = Set<String>()
        return labels.filter { label in
            let key = label.source + ":" + label.value
            return !label.negated && !negated.contains(key) && seen.insert(key).inserted
                && decision(labels: [label], authorDID: authorDID) == .warn
        }
    }

    private static func visibility(_ value: String?) -> SocialModerationDecision? {
        switch value {
        case "ignore": .show
        case "warn": .warn
        case "hide": .hide
        default: nil
        }
    }

    // Matches ATProto's built-in labels. Custom definitions cannot override reserved values.
    private static let builtins: [String: Definition] = [
        "!hide": Definition(visibility: .hide, configurable: false),
        "!warn": Definition(visibility: .warn, configurable: false),
        "porn": Definition(visibility: .hide, adult: true, allowsSelf: true),
        "sexual": Definition(visibility: .warn, adult: true, allowsSelf: true),
        "nudity": Definition(visibility: .show, allowsSelf: true),
        "graphic-media": Definition(visibility: .warn, adult: true, allowsSelf: true),
        "gore": Definition(visibility: .warn, adult: true, allowsSelf: true),
    ]
}
