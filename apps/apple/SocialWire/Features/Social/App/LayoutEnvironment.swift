import Navigation
import SwiftUI

extension EnvironmentValues {
    /// The scene's layout tier. Computed once in `SocialRootView` from size class and width.
    @Entry var layoutTier: LayoutTier = .compact
    /// Active reserved regions (the iPhone Duo fold and camera areas) in root coordinates.
    @Entry var reservedRegionLayout = ReservedRegionLayout()
}
