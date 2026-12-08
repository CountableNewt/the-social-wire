import UIKit

enum ComposerImageProcessor {
    // app.bsky.embed.images defines the maximum image blob size as 2,000,000 bytes.
    // com.atproto.server.describeServer does not advertise a server-specific override.
    static let maximumByteCount = 2_000_000
    private static let maximumDimension = 4_000.0

    static func prepare(_ data: Data, mimeType: String) -> (data: Data, mimeType: String)? {
        guard let original = UIImage(data: data) else { return nil }
        // Re-encoding a GIF through UIImage would silently discard its animation.
        if mimeType.lowercased() == "image/gif" {
            return data.count <= maximumByteCount ? (data, mimeType) : nil
        }
        let largestDimension = pixelDimensions(of: original).largest
        if data.count <= maximumByteCount, largestDimension <= maximumDimension {
            return (data, mimeType)
        }
        return compressed(original, maximumByteCount: maximumByteCount, maximumDimension: maximumDimension)
    }

    // app.bsky.embed.external caps link-card thumbnails at 1,000,000 bytes.
    static let cardThumbnailMaximumByteCount = 1_000_000
    private static let cardThumbnailMaximumDimension = 2_000.0
    private static let cardThumbnailMimeTypes: Set<String> = ["image/jpeg", "image/png", "image/webp"]

    /// Publisher og:images are often over the card limit or in formats Bluesky
    /// will not accept (AVIF, GIF, SVG rasterized by UIKit); re-encode them as
    /// JPEG instead of dropping the thumbnail, matching the web composer.
    static func prepareCardThumbnail(_ data: Data, mimeType: String) -> (data: Data, mimeType: String)? {
        guard !data.isEmpty, let original = UIImage(data: data) else { return nil }
        if cardThumbnailMimeTypes.contains(mimeType.lowercased()), data.count <= cardThumbnailMaximumByteCount {
            return (data, mimeType.lowercased())
        }
        return compressed(
            original,
            maximumByteCount: cardThumbnailMaximumByteCount,
            maximumDimension: cardThumbnailMaximumDimension,
            background: .white
        )
    }

    /// JPEG has no alpha channel; `background` paints transparent regions
    /// (otherwise rendered black) before encoding.
    private static func compressed(
        _ original: UIImage,
        maximumByteCount: Int,
        maximumDimension: CGFloat,
        background: UIColor? = nil
    ) -> (data: Data, mimeType: String)? {
        var image = resizedImage(original, maximumDimension: maximumDimension, background: background)
        for quality in stride(from: 0.9, through: 0.3, by: -0.1) {
            if let encoded = image.jpegData(compressionQuality: quality),
               encoded.count <= maximumByteCount {
                return (encoded, "image/jpeg")
            }
        }

        while true {
            let largestDimension = pixelDimensions(of: image).largest
            guard largestDimension > 800 else { break }
            let nextMaximumDimension = largestDimension * 0.8
            image = resizedImage(image, maximumDimension: nextMaximumDimension)
            if let encoded = image.jpegData(compressionQuality: 0.72),
               encoded.count <= maximumByteCount {
                return (encoded, "image/jpeg")
            }
        }
        return nil
    }

    private static func resizedImage(_ image: UIImage, maximumDimension: CGFloat, background: UIColor? = nil) -> UIImage {
        let dimensions = pixelDimensions(of: image)
        guard dimensions.largest > maximumDimension || background != nil else { return image }
        let scale = min(1, maximumDimension / dimensions.largest)
        let size = CGSize(width: dimensions.width * scale, height: dimensions.height * scale)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = background != nil
        return UIGraphicsImageRenderer(size: size, format: format).image { context in
            if let background {
                background.setFill()
                context.fill(CGRect(origin: .zero, size: size))
            }
            image.draw(in: CGRect(origin: .zero, size: size))
        }
    }

    private static func pixelDimensions(of image: UIImage) -> (width: CGFloat, height: CGFloat, largest: CGFloat) {
        // UIImage.size includes the orientation transform; cgImage dimensions do not.
        // Match draw(in:), which also applies orientation, to avoid stretching rotated photos.
        let width = image.size.width * image.scale
        let height = image.size.height * image.scale
        return (width, height, max(width, height))
    }
}
