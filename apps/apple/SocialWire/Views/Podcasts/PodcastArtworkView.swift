import SwiftUI

/// Publisher artwork in whatever format the feed provides, with a neutral placeholder.
struct PodcastArtworkView: View {
    let url: String?
    var size: CGFloat = 56

    var body: some View {
        AsyncImage(url: url.flatMap(URL.init(string:))) { phase in
            if let image = phase.image {
                image.resizable().scaledToFill()
            } else {
                ZStack {
                    Color.secondary.opacity(0.15)
                    Image(systemName: "headphones").foregroundStyle(.secondary)
                }
            }
        }
        .frame(width: size, height: size)
        .clipShape(.rect(cornerRadius: size / 6))
        .accessibilityHidden(true)
    }
}
