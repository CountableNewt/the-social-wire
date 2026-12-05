import Foundation
import Observation

@MainActor
@Observable
final class SocialContentPreferencesModel {
    static let labels = [
        (id: "porn", name: "Explicit Sexual Content"),
        (id: "sexual", name: "Sexually Suggestive Content"),
        (id: "nudity", name: "Non-Sexual Nudity"),
        (id: "graphic-media", name: "Graphic Media"),
    ]
    var adultContentEnabled = false
    var visibility: [String: String] = [:]
    var isLoading = true
    var errorMessage: String?

    func load(services: AppServices) async {
        isLoading = true
        defer { isLoading = false }
        do {
            let data = try await services.preferencesRequest()
            let root = try JSONSerialization.jsonObject(with: data) as? [String: Any]
            guard let preferences = root?["preferences"] as? [[String: Any]] else {
                throw CocoaError(.coderReadCorrupt)
            }
            adultContentEnabled = preferences.last {
                $0["$type"] as? String == "app.bsky.actor.defs#adultContentPref"
            }?["enabled"] as? Bool ?? false
            let defaults = ["porn": "hide", "sexual": "warn", "nudity": "ignore", "graphic-media": "warn"]
            visibility = defaults
            for item in preferences where item["$type"] as? String == "app.bsky.actor.defs#contentLabelPref" && item["labelerDid"] == nil {
                if let label = item["label"] as? String, defaults[label] != nil,
                   let value = item["visibility"] as? String, ["ignore", "warn", "hide"].contains(value) {
                    visibility[label] = value
                }
            }
            errorMessage = nil
        } catch {
            errorMessage = "Couldn’t Load Content Preferences."
        }
    }

    func save(services: AppServices) async throws {
        // Refresh before replacing only the controls owned by this screen.
        let data = try await services.preferencesRequest()
        let root = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        guard var preferences = root?["preferences"] as? [[String: Any]] else {
            throw CocoaError(.coderReadCorrupt)
        }
        let identifiers = Set(Self.labels.map(\.id))
        preferences.removeAll { item in
            item["$type"] as? String == "app.bsky.actor.defs#adultContentPref"
                || (item["$type"] as? String == "app.bsky.actor.defs#contentLabelPref"
                    && item["labelerDid"] == nil && identifiers.contains(item["label"] as? String ?? ""))
        }
        preferences.append(["$type": "app.bsky.actor.defs#adultContentPref", "enabled": adultContentEnabled])
        for label in Self.labels {
            preferences.append(["$type": "app.bsky.actor.defs#contentLabelPref", "label": label.id,
                                "visibility": visibility[label.id] ?? "warn"])
        }
        try await services.preferencesUpdate(JSONSerialization.data(withJSONObject: ["preferences": preferences]))
    }
}
