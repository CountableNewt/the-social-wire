import SwiftUI

enum AppFontPreference: String, CaseIterable, Identifiable {
    case rounded
    case serif
    case mono

    var id: Self { self }

    var title: String {
        switch self {
        case .rounded: "Rounded"
        case .serif: "Serif"
        case .mono: "Mono"
        }
    }

    var design: Font.Design {
        switch self {
        case .rounded: .rounded
        case .serif: .serif
        case .mono: .monospaced
        }
    }
}
