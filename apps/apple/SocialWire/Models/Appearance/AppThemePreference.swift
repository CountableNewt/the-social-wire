import SwiftUI

enum AppThemePreference: String, CaseIterable, Identifiable {
    case system
    case light
    case sepia
    case dark
    case charcoal

    var id: Self { self }
    var title: String {
        switch self {
        case .light: "White"
        case .dark: "Black"
        default: rawValue.capitalized
        }
    }

    var canvas: Color? {
        switch self {
        case .sepia: Color(.sRGB, red: 245/255, green: 236/255, blue: 216/255)
        case .charcoal: Color(.sRGB, red: 34/255, green: 36/255, blue: 40/255)
        default: nil
        }
    }

    var colorScheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light, .sepia: .light
        case .dark, .charcoal: .dark
        }
    }
}
