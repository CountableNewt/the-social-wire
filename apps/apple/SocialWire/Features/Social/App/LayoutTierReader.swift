import Navigation
import SwiftUI

/// Publishes the scene's `LayoutTier` into the environment.
///
/// The container width is coarsened to a tier inside the geometry transform, so a resize only
/// propagates when the tier actually changes. Holding the raw width in the shell's `@State`
/// instead would re-evaluate the entire hierarchy on every pixel of a drag.
struct LayoutTierReader: ViewModifier {
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @State private var tier: LayoutTier = .compact

    func body(content: Content) -> some View {
        // Captured as a plain value so the transform doesn't reach back into the modifier.
        let isHorizontallyRegular = horizontalSizeClass == .regular

        return content
            .environment(\.layoutTier, tier)
            .onGeometryChange(for: LayoutTier.self) { proxy in
                LayoutTier(isHorizontallyRegular: isHorizontallyRegular, width: proxy.size.width)
            } action: { newTier in
                tier = newTier
            }
    }
}

extension View {
    /// Derives the layout tier from this container's size class and width — never from device
    /// idiom or orientation — and publishes it to descendants.
    func readsLayoutTier() -> some View {
        modifier(LayoutTierReader())
    }
}
