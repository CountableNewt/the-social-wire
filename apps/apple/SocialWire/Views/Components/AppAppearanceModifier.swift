import SwiftUI

struct AppAppearanceModifier: ViewModifier {
    @AppStorage(AppAccentColor.storageKey) private var accentRaw = AppAccentColor.indigo.rawValue
    @AppStorage("the-social-wire.theme.v1") private var themeRaw = AppThemePreference.system.rawValue
    @AppStorage("the-social-wire.font.v1") private var fontRaw = AppFontPreference.rounded.rawValue
    @AppStorage("the-social-wire.bold-text.v1") private var boldText = false

    func body(content: Content) -> some View {
        content
            .tint(accent.color)
            .accentColor(accent.color)
            .environment(\.appAccentColor, accent.color)
            .preferredColorScheme(theme.colorScheme)
            .fontDesign(font.design)
            .fontWeight(boldText ? .bold : nil)
    }

    private var accent: AppAccentColor {
        AppAccentColor(storedRawValue: accentRaw)
    }

    private var theme: AppThemePreference {
        AppThemePreference(rawValue: themeRaw) ?? .system
    }

    private var font: AppFontPreference {
        AppFontPreference(rawValue: fontRaw) ?? .rounded
    }
}

extension View {
    func appAppearance() -> some View {
        modifier(AppAppearanceModifier())
    }
}
