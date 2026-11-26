#if canImport(UIKit)
import UIKit

/// SwiftUI's `.fontDesign` does not reach UIKit-hosted navigation titles, so the
/// bar's title attributes are set directly. Only text attributes change; the
/// system bar background and Liquid Glass styling are left untouched.
enum RoundedNavigationTitleAppearance {
    @MainActor
    static func apply() {
        let navigationBar = UINavigationBar.appearance()
        navigationBar.titleTextAttributes = [.font: roundedFont(.headline)]
        navigationBar.largeTitleTextAttributes = [.font: roundedFont(.largeTitle, traits: .traitBold)]
    }

    private static func roundedFont(_ style: UIFont.TextStyle, traits: UIFontDescriptor.SymbolicTraits = []) -> UIFont {
        var descriptor = UIFontDescriptor.preferredFontDescriptor(withTextStyle: style)
        if !traits.isEmpty, let traited = descriptor.withSymbolicTraits(traits) {
            descriptor = traited
        }
        if let rounded = descriptor.withDesign(.rounded) {
            descriptor = rounded
        }
        return UIFont(descriptor: descriptor, size: 0)
    }
}
#endif
