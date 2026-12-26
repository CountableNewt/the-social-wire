import Feeds
import SwiftUI

struct PostImageView: View {
    @Environment(\.socialTerms) private var terms
    let image: TimelineImage
    var displayAspectRatio: CGFloat?
    var onAspectRatioLoaded: ((CGFloat) -> Void)?

    init(image: TimelineImage, displayAspectRatio: CGFloat? = nil, onAspectRatioLoaded: ((CGFloat) -> Void)? = nil) {
        self.image = image
        self.displayAspectRatio = displayAspectRatio
        self.onAspectRatioLoaded = onAspectRatioLoaded
    }

    var body: some View {
        FeedMediaViewport(aspectRatio: displayAspectRatio ?? aspectRatio, cornerRadius: 10) {
            TimelineImageMediaView(image: image, onAspectRatioLoaded: onAspectRatioLoaded)
        }
        .background(.fill.tertiary)
        .accessibilityLabel(image.altText.isEmpty ? "\(terms.post.rawValue) Image" : image.altText)
    }

    private var aspectRatio: CGFloat {
        guard let width = image.width, let height = image.height, height > 0 else { return 16 / 9 }
        return CGFloat(width) / CGFloat(height)
    }
}
