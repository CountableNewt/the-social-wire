import Foundation

struct AppleAppearancePreferences: Equatable, Sendable {
    var theme: String
    var font: String
    var accentColor: String
    var boldText: Bool

    init(values: [String: JSONValue]) {
        let theme = values["theme"]?.string ?? "system"
        let font = values["font"]?.string ?? "rounded"
        let accent = values["accentColor"]?.string ?? "indigo"
        self.theme = ["system", "light", "dark"].contains(theme) ? theme : "system"
        self.font = ["rounded", "serif", "mono"].contains(font) ? font : "rounded"
        self.accentColor = ["red", "orange", "yellow", "green", "mint", "teal", "cyan", "blue", "indigo", "purple", "pink"].contains(accent) ? accent : "indigo"
        self.boldText = values["boldText"] == .bool(true)
    }

    var values: [String: JSONValue] {
        ["theme": .string(theme), "font": .string(font), "accentColor": .string(accentColor), "boldText": .bool(boldText)]
    }

    static func local(defaults: UserDefaults = .standard) -> Self {
        Self(values: [
            "theme": .string(defaults.string(forKey: "the-social-wire.theme.v1") ?? "system"),
            "font": .string(defaults.string(forKey: "the-social-wire.font.v1") ?? "rounded"),
            "accentColor": .string(defaults.string(forKey: "the-social-wire.accent-color.v1") ?? "indigo"),
            "boldText": .bool(defaults.bool(forKey: "the-social-wire.bold-text.v1")),
        ])
    }

    func apply(defaults: UserDefaults = .standard) {
        defaults.set(theme, forKey: "the-social-wire.theme.v1")
        defaults.set(font, forKey: "the-social-wire.font.v1")
        defaults.set(accentColor, forKey: "the-social-wire.accent-color.v1")
        defaults.set(boldText, forKey: "the-social-wire.bold-text.v1")
    }
}
