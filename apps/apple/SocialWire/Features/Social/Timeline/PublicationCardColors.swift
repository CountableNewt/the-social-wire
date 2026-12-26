import SwiftUI

/// Validates publisher-supplied colors and chooses readable text for the card.
struct PublicationCardColors {
    static var defaultBackground: Color {
#if os(macOS)
        Color.primary.opacity(0.05)
#else
        Color(uiColor: .secondarySystemBackground)
#endif
    }

    let background: Color
    let foreground: Color

    init?(background: String?, foreground: String?) {
        guard let background, let bg = Self.components(background) else { return nil }
        let preferred = foreground.flatMap(Self.components)
        let text: (Double, Double, Double)
        if let preferred, Self.contrast(bg, preferred) >= 4.5 {
            text = preferred
        } else {
            let white = (1.0, 1.0, 1.0)
            let dark = (17.0 / 255, 24.0 / 255, 39.0 / 255)
            text = Self.contrast(bg, white) >= Self.contrast(bg, dark) ? white : dark
        }
        self.background = Color(red: bg.0, green: bg.1, blue: bg.2)
        self.foreground = Color(red: text.0, green: text.1, blue: text.2)
    }

    private static func components(_ value: String) -> (Double, Double, Double)? {
        guard value.count == 7, value.first == "#",
              value.dropFirst().allSatisfy({ $0.isHexDigit && $0.isASCII }),
              let number = UInt32(value.dropFirst(), radix: 16) else { return nil }
        return (Double((number >> 16) & 255) / 255, Double((number >> 8) & 255) / 255, Double(number & 255) / 255)
    }

    private static func contrast(_ a: (Double, Double, Double), _ b: (Double, Double, Double)) -> Double {
        func luminance(_ color: (Double, Double, Double)) -> Double {
            func linear(_ value: Double) -> Double {
                value <= 0.03928 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
            }
            return 0.2126 * linear(color.0) + 0.7152 * linear(color.1) + 0.0722 * linear(color.2)
        }
        let first = luminance(a), second = luminance(b)
        return (max(first, second) + 0.05) / (min(first, second) + 0.05)
    }
}
