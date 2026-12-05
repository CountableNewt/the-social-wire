import Foundation

extension SocialWireAppModel {
    func setArticleLabelVisibility(_ visibility: ArticleLabelVisibility, for label: String) async {
        guard let viewer = viewerDID, label == "sexual" || label == "ai-generated" else { return }
        do {
            let saved = try await pds.upsertArticleLabelPreference(visibility.rawValue, label: label)
            guard viewerDID == viewer else { return }
            preferencesFromGateway = saved
        } catch {
            guard viewerDID == viewer else { return }
            errorMessage = "Couldn’t Save Article Moderation Settings. \(error.localizedDescription)"
        }
    }
    func synchronizeAppleAppearance(onlyIfAbsent: Bool = false) async {
        guard let viewer = viewerDID else { return }
        let local = AppleAppearancePreferences.local()
        if !onlyIfAbsent, preferencesFromGateway?.appleAppearance == local.values { return }
        do {
            let saved = try await pds.upsertAppleAppearance(local.values, onlyIfAbsent: onlyIfAbsent)
            guard viewerDID == viewer else { return }
            preferencesFromGateway = saved
            if let appearance = saved.appleAppearance {
                AppleAppearancePreferences(values: appearance).apply()
            }
        } catch {
            guard viewerDID == viewer else { return }
            errorMessage = "Couldn’t Sync Appearance Settings. \(error.localizedDescription)"
        }
    }

}
