import Foundation

struct AppleAppearancePreferences: Equatable, Sendable {
    var theme: String
    var font: String
    var accentColor: String
    var boldText: Bool
    var glowEnabled: Bool

    init(values: [String: JSONValue]) {
        let theme = values["theme"]?.string ?? "system"
        let font = values["font"]?.string ?? "rounded"
        let accent = values["accentColor"]?.string ?? "indigo"
        self.theme = AppThemePreference(rawValue: theme)?.rawValue ?? "system"
        self.glowEnabled = values["glowEnabled"] != .bool(false)
        self.font = ["rounded", "serif", "mono"].contains(font) ? font : "rounded"
        self.accentColor = ["red", "orange", "yellow", "green", "mint", "teal", "cyan", "blue", "indigo", "purple", "pink"].contains(accent) ? accent : "indigo"
        self.boldText = values["boldText"] == .bool(true)
    }

    var values: [String: JSONValue] {
        ["theme": .string(theme), "font": .string(font), "accentColor": .string(accentColor), "boldText": .bool(boldText), "glowEnabled": .bool(glowEnabled)]
    }

    static func local(defaults: UserDefaults = .standard) -> Self {
        Self(values: [
            "theme": .string(defaults.string(forKey: "the-social-wire.theme.v1") ?? "system"),
            "font": .string(defaults.string(forKey: "the-social-wire.font.v1") ?? "rounded"),
            "accentColor": .string(defaults.string(forKey: "the-social-wire.accent-color.v1") ?? "indigo"),
            "glowEnabled": .bool(defaults.object(forKey: "the-social-wire.glow.v1") as? Bool ?? true),
            "boldText": .bool(defaults.bool(forKey: "the-social-wire.bold-text.v1")),
        ])
    }

    func apply(defaults: UserDefaults = .standard) {
        defaults.set(glowEnabled, forKey: "the-social-wire.glow.v1")
        defaults.set(theme, forKey: "the-social-wire.theme.v1")
        defaults.set(font, forKey: "the-social-wire.font.v1")
        defaults.set(accentColor, forKey: "the-social-wire.accent-color.v1")
        defaults.set(boldText, forKey: "the-social-wire.bold-text.v1")
    }
}
