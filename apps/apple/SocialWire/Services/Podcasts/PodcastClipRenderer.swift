import AVFoundation
import CoreGraphics
import Foundation
#if canImport(UIKit)
import UIKit
#endif

/// Renders clips on device. AVFoundation reads byte ranges straight from the publisher
/// (or a downloaded file), so no server ever handles episode audio.
enum PodcastClipRenderer {
    static let maximumSeconds = 600.0
    static let minimumSeconds = 1.0

    struct Card: Sendable {
        let showTitle: String
        let episodeTitle: String
        let clipTitle: String
        let artwork: Data?
        let captions: [PodcastTranscriptCue]
        let clipStart: Double
    }

    static func validate(start: Double, end: Double, duration: Double?) -> String? {
        guard start.isFinite, end.isFinite, start >= 0 else { return "Choose A Valid Start Time." }
        let length = end - start
        if length < minimumSeconds { return "Clips Must Be At Least One Second Long." }
        if length > maximumSeconds { return "Clips Can Be At Most Ten Minutes Long." }
        if let duration, duration > 0, end > duration + 0.5 { return "The Clip Ends After The Episode." }
        return nil
    }

    private static func temporaryURL(_ ext: String) -> URL {
        FileManager.default.temporaryDirectory.appending(path: "podcast-clip-\(UUID().uuidString).\(ext)")
    }

    /// AAC in MP4 (`audio/mp4`), the format published in the clip record.
    nonisolated static func renderAudio(source: URL, start: Double, end: Double) async throws -> URL {
        let asset = AVURLAsset(url: source)
        guard let export = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetAppleM4A) else {
            throw SocialWireError.badResponse("This Episode Cannot Be Clipped.")
        }
        let output = temporaryURL("m4a")
        export.timeRange = CMTimeRange(start: CMTime(seconds: start, preferredTimescale: 600), end: CMTime(seconds: end, preferredTimescale: 600))
        try await export.export(to: output, as: .m4a)
        return output
    }

    /// A square H.264 video of the artwork, titles and captions over the clip audio,
    /// for sharing to Bluesky or anywhere else from the share sheet.
    nonisolated static func renderVideo(audio: URL, card: Card) async throws -> URL {
        let audioAsset = AVURLAsset(url: audio)
        let duration = try await audioAsset.load(.duration).seconds
        let still = temporaryURL("mp4")
        try await writeStillVideo(to: still, duration: duration, card: card)
        let composition = AVMutableComposition()
        let videoAsset = AVURLAsset(url: still)
        let range = CMTimeRange(start: .zero, duration: CMTime(seconds: duration, preferredTimescale: 600))
        if let track = try await videoAsset.loadTracks(withMediaType: .video).first,
           let target = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) {
            try target.insertTimeRange(range, of: track, at: .zero)
        }
        if let track = try await audioAsset.loadTracks(withMediaType: .audio).first,
           let target = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) {
            try target.insertTimeRange(range, of: track, at: .zero)
        }
        guard let export = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetPassthrough) else {
            throw SocialWireError.badResponse("The Clip Video Could Not Be Created.")
        }
        let output = temporaryURL("mp4")
        try await export.export(to: output, as: .mp4)
        try? FileManager.default.removeItem(at: still)
        return output
    }

    /// One frame per second keeps captions current while the file stays small.
    private nonisolated static func writeStillVideo(to url: URL, duration: Double, card: Card) async throws {
        let size = 720
        let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: size, AVVideoHeightKey: size,
            AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 900_000, AVVideoMaxKeyFrameIntervalKey: 5],
        ])
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: size, kCVPixelBufferHeightKey as String: size,
        ])
        writer.add(input)
        guard writer.startWriting() else { throw writer.error ?? SocialWireError.badResponse("The Clip Video Could Not Be Created.") }
        writer.startSession(atSourceTime: .zero)
        let artwork = card.artwork.flatMap { CGImageSourceCreateWithData($0 as CFData, nil) }.flatMap { CGImageSourceCreateImageAtIndex($0, 0, nil) }
        var second = 0
        while Double(second) < duration {
            while !input.isReadyForMoreMediaData { try await Task.sleep(for: .milliseconds(10)) }
            guard let pool = adaptor.pixelBufferPool else { throw SocialWireError.badResponse("The Clip Video Could Not Be Created.") }
            var buffer: CVPixelBuffer?
            CVPixelBufferPoolCreatePixelBuffer(nil, pool, &buffer)
            guard let buffer else { throw SocialWireError.badResponse("The Clip Video Could Not Be Created.") }
            draw(into: buffer, size: size, card: card, artwork: artwork, time: Double(second), duration: duration)
            adaptor.append(buffer, withPresentationTime: CMTime(seconds: Double(second), preferredTimescale: 600))
            second += 1
        }
        input.markAsFinished()
        await writer.finishWriting()
        if writer.status == .failed { throw writer.error ?? SocialWireError.badResponse("The Clip Video Could Not Be Created.") }
    }

    private nonisolated static func draw(into buffer: CVPixelBuffer, size: Int, card: Card, artwork: CGImage?, time: Double, duration: Double) {
        CVPixelBufferLockBaseAddress(buffer, [])
        defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
        guard let context = CGContext(data: CVPixelBufferGetBaseAddress(buffer), width: size, height: size, bitsPerComponent: 8,
            bytesPerRow: CVPixelBufferGetBytesPerRow(buffer), space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue) else { return }
        let height = CGFloat(size)
        context.setFillColor(CGColor(red: 0.07, green: 0.075, blue: 0.094, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: size, height: size))
        if let artwork { context.draw(artwork, in: CGRect(x: 48, y: height - 48 - 240, width: 240, height: 240)) }
#if canImport(UIKit)
        UIGraphicsPushContext(context)
        context.saveGState()
        context.translateBy(x: 0, y: height)
        context.scaleBy(x: 1, y: -1)
        let textX: CGFloat = artwork == nil ? 48 : 310
        let textWidth: CGFloat = artwork == nil ? 624 : 362
        func text(_ value: String, _ rect: CGRect, _ font: UIFont, _ color: UIColor) {
            let style = NSMutableParagraphStyle()
            style.lineBreakMode = .byTruncatingTail
            (value as NSString).draw(with: rect, options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine],
                attributes: [.font: font, .foregroundColor: color, .paragraphStyle: style], context: nil)
        }
        text(card.showTitle, CGRect(x: textX, y: 56, width: textWidth, height: 110), .systemFont(ofSize: 30, weight: .semibold), .white)
        text(card.episodeTitle, CGRect(x: textX, y: 176, width: textWidth, height: 100), .systemFont(ofSize: 24), UIColor(white: 0.75, alpha: 1))
        text(card.clipTitle, CGRect(x: 48, y: 318, width: 624, height: 96), .systemFont(ofSize: 34, weight: .semibold), .white)
        let position = card.clipStart + time
        if let caption = card.captions.last(where: { $0.startSeconds <= position && ($0.endSeconds.map { position < $0 } ?? true) })?.text {
            text(caption, CGRect(x: 48, y: 450, width: 624, height: 180), .systemFont(ofSize: 28), UIColor(white: 0.92, alpha: 1))
        }
        context.restoreGState()
        UIGraphicsPopContext()
#endif
        context.setFillColor(CGColor(red: 0.19, green: 0.2, blue: 0.23, alpha: 1))
        context.fill(CGRect(x: 48, y: 44, width: 624, height: 6))
        context.setFillColor(CGColor(red: 0.31, green: 0.55, blue: 1, alpha: 1))
        context.fill(CGRect(x: 48, y: 44, width: 624 * min(1, time / max(duration, 1)), height: 6))
    }
}
