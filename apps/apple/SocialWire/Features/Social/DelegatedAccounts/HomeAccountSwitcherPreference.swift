import Foundation

/// Per-viewer preference controlling whether the quick account switcher appears on Social Home.
///
/// Defaults to enabled; the switcher still stays hidden automatically until at least one
/// delegated account is linked and signed in.
enum HomeAccountSwitcherPreference {
    private static let keyPrefix = "the-social-wire.home-account-switcher.v1."

    static func storageKey(for viewerDID: String) -> String {
        keyPrefix + viewerDID
    }

    static func isEnabled(for viewerDID: String, defaults: UserDefaults = .standard) -> Bool {
        guard !viewerDID.isEmpty else { return true }
        let key = storageKey(for: viewerDID)
        guard defaults.object(forKey: key) != nil else { return true }
        return defaults.bool(forKey: key)
    }

    static func setEnabled(_ enabled: Bool, for viewerDID: String, defaults: UserDefaults = .standard) {
        guard !viewerDID.isEmpty else { return }
        defaults.set(enabled, forKey: storageKey(for: viewerDID))
    }
}
