import AVFoundation
import Foundation

/// Finds skippable pauses on device: -35 dB, at least 0.35 s, with 0.10 s padding at each speech edge.
enum PodcastSilenceAnalyzer {
    static let thresholdDecibels: Float = -35
    static let minimumSeconds = 0.35
    static let paddingSeconds = 0.1
    private static let windowSeconds = 0.05

    nonisolated static func analyze(_ url: URL) async throws -> [PodcastSilenceInterval] {
        let asset = AVURLAsset(url: url)
        guard let track = try await asset.loadTracks(withMediaType: .audio).first else { return [] }
        let reader = try AVAssetReader(asset: asset)
        let sampleRate = 8_000.0
        let output = AVAssetReaderTrackOutput(track: track, outputSettings: [
            AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: sampleRate, AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false,
        ])
        reader.add(output)
        guard reader.startReading() else { throw reader.error ?? SocialWireError.badResponse("This Episode Cannot Be Analyzed.") }
        let threshold = powf(10, thresholdDecibels / 20)
        let windowFrames = Int(sampleRate * windowSeconds)
        var intervals: [PodcastSilenceInterval] = []
        var sum: Float = 0, count = 0, frame = 0
        var silentSince: Double?
        while let buffer = output.copyNextSampleBuffer() {
            try Task.checkCancellation()
            guard let block = CMSampleBufferGetDataBuffer(buffer) else { continue }
            let length = CMBlockBufferGetDataLength(block)
            var data = [Float](repeating: 0, count: length / MemoryLayout<Float>.size)
            _ = data.withUnsafeMutableBytes { CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: length, destination: $0.baseAddress!) }
            for sample in data {
                sum += sample * sample
                count += 1
                frame += 1
                guard count == windowFrames else { continue }
                let start = Double(frame - count) / sampleRate
                if sqrtf(sum / Float(count)) < threshold {
                    if silentSince == nil { silentSince = start }
                } else if let since = silentSince {
                    if start - since >= minimumSeconds, start - paddingSeconds > since + paddingSeconds {
                        intervals.append(PodcastSilenceInterval(start: since + paddingSeconds, end: start - paddingSeconds))
                    }
                    silentSince = nil
                }
                sum = 0
                count = 0
            }
        }
        if reader.status == .failed { throw reader.error ?? SocialWireError.badResponse("This Episode Cannot Be Analyzed.") }
        return intervals
    }
}
