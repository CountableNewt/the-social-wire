import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers
#if canImport(UIKit)
import UIKit
#endif

enum ComposerImageProcessor {
    // app.bsky.embed.images defines the maximum image blob size as 2,000,000 bytes.
    static let maximumByteCount = 2_000_000
    private static let maximumDimension = 4_000

    // app.bsky.embed.external caps link-card thumbnails at 1,000,000 bytes.
    static let cardThumbnailMaximumByteCount = 1_000_000
    private static let cardThumbnailMaximumDimension = 2_000
    private static let cardThumbnailMimeTypes: Set<String> = ["image/jpeg", "image/png", "image/webp"]

    static func prepare(_ data: Data, mimeType: String) -> (data: Data, mimeType: String)? {
        guard let source = imageSource(data), let size = pixelDimensions(of: source) else { return nil }
        // Re-encoding a GIF would silently discard its animation.
        if mimeType.lowercased() == "image/gif" {
            return data.count <= maximumByteCount ? (data, mimeType) : nil
        }
        if data.count <= maximumByteCount, max(size.width, size.height) <= maximumDimension {
            return (data, mimeType)
        }
        return compressed(source, maximumByteCount: maximumByteCount, maximumDimension: maximumDimension)
    }

    static func prepareCardThumbnail(_ data: Data, mimeType: String) -> (data: Data, mimeType: String)? {
        guard let source = imageSource(data), pixelDimensions(of: source) != nil else { return nil }
        if cardThumbnailMimeTypes.contains(mimeType.lowercased()), data.count <= cardThumbnailMaximumByteCount {
            return (data, mimeType.lowercased())
        }
        return compressed(
            source,
            maximumByteCount: cardThumbnailMaximumByteCount,
            maximumDimension: cardThumbnailMaximumDimension
        )
    }

    static func pixelDimensions(of data: Data) -> (width: Int, height: Int)? {
        guard let source = imageSource(data) else { return nil }
        return pixelDimensions(of: source)
    }

    private static func imageSource(_ data: Data) -> CGImageSource? {
        if let source = CGImageSourceCreateWithData(data as CFData, nil), CGImageSourceGetCount(source) > 0 {
            return source
        }
#if canImport(UIKit)
        // Keep accepting vector previews that UIKit rasterizes but ImageIO cannot decode.
        if let png = UIImage(data: data)?.pngData() {
            return CGImageSourceCreateWithData(png as CFData, nil)
        }
#endif
        return nil
    }

    private static func pixelDimensions(of source: CGImageSource) -> (width: Int, height: Int)? {
        guard let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int, width > 0,
              let height = properties[kCGImagePropertyPixelHeight] as? Int, height > 0 else { return nil }
        // EXIF orientations 5–8 swap axes, including the two mirrored rotations.
        let orientation = properties[kCGImagePropertyOrientation] as? Int ?? 1
        return (5...8).contains(orientation) ? (height, width) : (width, height)
    }

    private static func compressed(
        _ source: CGImageSource,
        maximumByteCount: Int,
        maximumDimension: Int
    ) -> (data: Data, mimeType: String)? {
        var limit = maximumDimension
        while let image = thumbnail(source, maximumDimension: limit) {
            let qualities = limit == maximumDimension ? Array(stride(from: 0.9, through: 0.3, by: -0.1)) : [0.72]
            for quality in qualities {
                let bytes = NSMutableData()
                guard let destination = CGImageDestinationCreateWithData(
                    bytes, UTType.jpeg.identifier as CFString, 1, nil
                ) else { return nil }
                let options: [CFString: Any] = [
                    kCGImageDestinationLossyCompressionQuality: quality,
                    kCGImageDestinationBackgroundColor: CGColor(gray: 1, alpha: 1)
                ]
                CGImageDestinationAddImage(destination, image, options as CFDictionary)
                if CGImageDestinationFinalize(destination), bytes.length <= maximumByteCount {
                    return (bytes as Data, "image/jpeg")
                }
            }
            let largest = max(image.width, image.height)
            guard largest > 800 else { break }
            limit = Int(Double(largest) * 0.8)
        }
        return nil
    }

    private static func thumbnail(_ source: CGImageSource, maximumDimension: Int) -> CGImage? {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maximumDimension
        ]
        return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    }
}
