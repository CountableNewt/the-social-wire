import SwiftUI

enum AppThemeColor: String, CaseIterable, Identifiable {
    case red
    case orange
    case yellow
    case green
    case mint
    case teal
    case cyan
    case blue
    case indigo
    case purple
    case pink

    var id: Self { self }

    var color: Color {
        switch self {
        case .red: .red
        case .orange: .orange
        case .yellow: .yellow
        case .green: .green
        case .mint: .mint
        case .teal: .teal
        case .cyan: .cyan
        case .blue: .blue
        case .indigo: .indigo
        case .purple: .purple
        case .pink: .pink
        }
    }

    var label: LocalizedStringResource {
        switch self {
        case .red: "Red"
        case .orange: "Orange"
        case .yellow: "Yellow"
        case .green: "Green"
        case .mint: "Mint"
        case .teal: "Teal"
        case .cyan: "Cyan"
        case .blue: "Blue"
        case .indigo: "Indigo"
        case .purple: "Purple"
        case .pink: "Pink"
        }
    }
}

extension AppThemeColor {
    // Preserve the exact wire values from web accentSwatches.ts.
    static let badgeSwatches: [AppThemeColor: String] = [
        .red: "oklch(0.56 0.22 22)",
        .orange: "oklch(0.72 0.18 55)",
        .yellow: "oklch(0.85 0.17 92)",
        .green: "oklch(0.56 0.17 150)",
        .mint: "oklch(0.76 0.13 180)",
        .teal: "oklch(0.64 0.11 210)",
        .cyan: "oklch(0.7 0.14 235)",
        .blue: "oklch(0.55 0.22 258)",
        .indigo: "oklch(0.49 0.255 289)",
        .purple: "oklch(0.55 0.24 315)",
        .pink: "oklch(0.6 0.23 5)",
    ]

    static func badgeColor(_ value: String) -> Color? {
        if let theme = badgeSwatches.first(where: { $0.value == value })?.key { return theme.color }
        guard value.wholeMatch(of: /#[0-9a-fA-F]{6}/) != nil,
              let rgb = UInt32(value.dropFirst(), radix: 16) else { return nil }
        return Color(red: Double(rgb >> 16) / 255, green: Double((rgb >> 8) & 255) / 255, blue: Double(rgb & 255) / 255)
    }
}
