import SwiftUI

extension EnvironmentValues {
    @Entry var themeCanvasColor: Color? = nil
}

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
            .environment(\.themeCanvasColor, theme.canvas)
            .environment(\.backgroundStyle, theme.canvas.map { AnyShapeStyle($0) })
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

private struct ThemeCanvasModifier: ViewModifier {
    @Environment(\.themeCanvasColor) private var canvas

    func body(content: Content) -> some View {
        content
            .scrollContentBackground(canvas == nil ? .automatic : .hidden)
            .background(canvas ?? .clear)
    }
}

extension View {
    func themeCanvas() -> some View {
        modifier(ThemeCanvasModifier())
    }

    func appAppearance() -> some View {
        modifier(AppAppearanceModifier())
    }
}
