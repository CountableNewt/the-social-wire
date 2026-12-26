import SwiftUI

/// Publishes the scene's reserved regions into the environment as `reservedRegionLayout`.
struct ReservedRegionReader: ViewModifier {
    @State private var layout = ReservedRegionLayout()

    func body(content: Content) -> some View {
        content
            .environment(\.reservedRegionLayout, layout)
            .onGeometryChange(for: ReservedRegionLayout.self, of: Self.regions) { layout = $0 }
    }

    nonisolated private static func regions(in proxy: GeometryProxy) -> ReservedRegionLayout {
        guard #available(iOS 27.1, macOS 27.1, *) else { return ReservedRegionLayout() }
        return ReservedRegionLayout(
            division: proxy.reservedRegions(kind: .division).first(where: \.isActive)?.frame,
            occlusions: proxy.reservedRegions(kind: .occlusion).filter(\.isActive).map(\.frame)
        )
    }
}

extension View {
    func readsReservedRegions() -> some View {
        modifier(ReservedRegionReader())
    }
}
