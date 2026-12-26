import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
@testable import SocialWire

@Suite("Composer Card Thumbnails")
struct ComposerCardThumbnailTests {
    @Test("Small uploadable thumbnails keep their original bytes")
    func keepsSmallThumbnail() throws {
        let png = try image(width: 120, height: 63)
        let prepared = try #require(ComposerImageProcessor.prepareCardThumbnail(png, mimeType: "image/png"))
        #expect(prepared.data == png)
        #expect(prepared.mimeType == "image/png")
    }

    @Test("Oversized og:images are re-encoded under the 1 MB card limit")
    func compressesOversizedThumbnail() throws {
        let noisy = try image(width: 2400, height: 1260, noise: true)
        #expect(noisy.count > ComposerImageProcessor.cardThumbnailMaximumByteCount)
        let prepared = try #require(ComposerImageProcessor.prepareCardThumbnail(noisy, mimeType: "image/png"))
        #expect(prepared.mimeType == "image/jpeg")
        #expect(prepared.data.count <= ComposerImageProcessor.cardThumbnailMaximumByteCount)
        let decoded = try #require(ComposerImageProcessor.pixelDimensions(of: prepared.data))
        #expect(max(decoded.width, decoded.height) <= 2_000)
    }

    @Test("Formats Bluesky rejects are converted to JPEG")
    func convertsUnsupportedFormat() throws {
        let png = try image(width: 64, height: 64)
        let prepared = try #require(ComposerImageProcessor.prepareCardThumbnail(png, mimeType: "image/gif"))
        #expect(prepared.mimeType == "image/jpeg")
    }

    @Test("Undecodable data yields no thumbnail")
    func rejectsUndecodableData() {
        #expect(ComposerImageProcessor.prepareCardThumbnail(Data("not an image".utf8), mimeType: "image/png") == nil)
    }

    @Test("Rotated photos keep their display aspect ratio before and after downsampling")
    func rotatedPhoto() throws {
        let photo = try image(width: 4_800, height: 480, orientation: 6)
        let dimensions = try #require(ComposerImageProcessor.pixelDimensions(of: photo))
        #expect(dimensions.width == 480)
        #expect(dimensions.height == 4_800)
        let prepared = try #require(ComposerImageProcessor.prepare(photo, mimeType: "image/jpeg"))
        let result = try #require(ComposerImageProcessor.pixelDimensions(of: prepared.data))
        #expect(result.width == 400)
        #expect(result.height == 4_000)
    }

    @Test("GIF uploads preserve original bytes and reject oversized files")
    func gifUpload() throws {
        var gif = try image(width: 40, height: 20, type: .gif)
        let prepared = try #require(ComposerImageProcessor.prepare(gif, mimeType: "image/gif"))
        #expect(prepared.data == gif)
        gif.append(Data(count: ComposerImageProcessor.maximumByteCount))
        #expect(ComposerImageProcessor.prepare(gif, mimeType: "image/gif") == nil)
    }

    private func image(
        width: Int, height: Int, noise: Bool = false, orientation: Int = 1, type: UTType = .png
    ) throws -> Data {
        let context = try #require(CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8,
            bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ))
        if noise {
            // Reproducible opaque noise keeps the PNG larger than the upload limit.
            let pixels = try #require(context.data).assumingMemoryBound(to: UInt32.self)
            var seed: UInt32 = 42
            for index in 0..<(width * height) {
                seed = seed &* 1_664_525 &+ 1_013_904_223
                pixels[index] = 0xff00_0000 | (seed >> 8)
            }
        } else {
            context.setFillColor(CGColor(gray: 0.5, alpha: 1))
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        }
        let image = try #require(context.makeImage())
        let bytes = NSMutableData()
        let format = orientation == 1 ? type : .jpeg
        let destination = try #require(CGImageDestinationCreateWithData(bytes, format.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(destination, image, [kCGImagePropertyOrientation: orientation] as CFDictionary)
        try #require(CGImageDestinationFinalize(destination))
        return bytes as Data
    }
}
