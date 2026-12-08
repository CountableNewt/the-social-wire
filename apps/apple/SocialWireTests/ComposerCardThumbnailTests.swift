import Foundation
import Testing
import UIKit
@testable import SocialWire

@Suite("Composer Card Thumbnails")
struct ComposerCardThumbnailTests {
    @Test("Small uploadable thumbnails keep their original bytes")
    func keepsSmallThumbnail() throws {
        let png = try #require(image(width: 120, height: 63).pngData())
        let prepared = try #require(ComposerImageProcessor.prepareCardThumbnail(png, mimeType: "image/png"))
        #expect(prepared.data == png)
        #expect(prepared.mimeType == "image/png")
    }

    @Test("Oversized og:images are re-encoded under the 1 MB card limit")
    func compressesOversizedThumbnail() throws {
        let noisy = try #require(image(width: 2400, height: 1260, noise: true).pngData())
        #expect(noisy.count > ComposerImageProcessor.cardThumbnailMaximumByteCount)
        let prepared = try #require(ComposerImageProcessor.prepareCardThumbnail(noisy, mimeType: "image/png"))
        #expect(prepared.mimeType == "image/jpeg")
        #expect(prepared.data.count <= ComposerImageProcessor.cardThumbnailMaximumByteCount)
        let decoded = try #require(UIImage(data: prepared.data))
        #expect(max(decoded.size.width, decoded.size.height) * decoded.scale <= 2_000)
    }

    @Test("Formats Bluesky rejects are converted to JPEG")
    func convertsUnsupportedFormat() throws {
        let png = try #require(image(width: 64, height: 64).pngData())
        let prepared = try #require(ComposerImageProcessor.prepareCardThumbnail(png, mimeType: "image/gif"))
        #expect(prepared.mimeType == "image/jpeg")
    }

    @Test("Undecodable data yields no thumbnail")
    func rejectsUndecodableData() {
        #expect(ComposerImageProcessor.prepareCardThumbnail(Data("not an image".utf8), mimeType: "image/png") == nil)
    }

    private func image(width: Int, height: Int, noise: Bool = false) -> UIImage {
        guard noise else {
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            return UIGraphicsImageRenderer(size: CGSize(width: width, height: height), format: format).image { context in
                UIColor.systemTeal.setFill()
                context.fill(CGRect(x: 0, y: 0, width: width, height: height))
            }
        }
        // Random opaque pixels defeat PNG compression, producing a multi-megabyte og:image.
        var generator = SystemRandomNumberGenerator()
        var pixels = (0..<(width * height)).flatMap { _ -> [UInt8] in
            let value = generator.next() as UInt32
            return [UInt8(truncatingIfNeeded: value), UInt8(truncatingIfNeeded: value >> 8), UInt8(truncatingIfNeeded: value >> 16), 255]
        }
        let cgImage = pixels.withUnsafeMutableBytes { buffer in
            CGContext(
                data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8,
                bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
            )?.makeImage()
        }
        return UIImage(cgImage: cgImage!)
    }
}
