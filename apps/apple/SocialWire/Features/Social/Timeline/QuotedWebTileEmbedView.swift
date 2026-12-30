import Feeds
import SwiftUI

/// Resolves and renders a directly quoted `ing.dasl.masl` Web Tile record, degrading
/// cleanly to a standard link card when unavailable.
struct QuotedWebTileEmbedView: View {
    let reference: WebTileReference
    @Environment(AppServices.self) private var services
    @State private var resolved: WebTileSocialMetadata?

    var body: some View {
        Group {
            if let resolved {
                WebTileEmbedView(metadata: resolved)
            } else {
                Link(destination: reference.fallbackURL()) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Web Tile")
                            .font(.subheadline.weight(.semibold))
                        Text(reference.fallbackURL().absoluteString)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    .padding(10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background {
                        RoundedRectangle(cornerRadius: 12)
                            .fill(PublicationCardColors.defaultBackground)
                    }
                    .overlay {
                        RoundedRectangle(cornerRadius: 12).stroke(.separator, lineWidth: 0.5)
                    }
                }
                .buttonStyle(.plain)
            }
        }
        .task(id: reference) {
            resolved = await services.resolveWebTile(reference)
        }
    }
}
