import SwiftUI

struct AnimatedImageView: View {
    private struct Request: Hashable {
        let source: AnimatedImageSource
        let firstFrameOnly: Bool
    }

    let source: AnimatedImageSource
    var contentMode: ContentMode = .fill
    var onAspectRatioLoaded: ((CGFloat) -> Void)?

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @State private var decodedImage = AnimatedImageDecoder.Result(frames: [])
    @State private var loadedSource: AnimatedImageSource?
    @State private var loadFailed = false
    @State private var isVisible = true
    @State private var loadGeneration = UUID()

    init(url: URL, contentMode: ContentMode = .fill, onAspectRatioLoaded: ((CGFloat) -> Void)? = nil) {
        source = .remote(url)
        self.contentMode = contentMode
        self.onAspectRatioLoaded = onAspectRatioLoaded
    }

    init(data: Data, contentMode: ContentMode = .fill) {
        source = .bytes(data)
        self.contentMode = contentMode
    }

    var body: some View {
        // Capture one immutable decode result for scheduled animation callbacks.
        // A restarted load can clear state before the old TimelineView is removed.
        let image = decodedImage
        Group {
            if loadedSource != source || image.frames.isEmpty {
                if loadedSource == source, loadFailed {
                    ContentUnavailableView("Image Unavailable", systemImage: "photo")
                } else {
                    ProgressView()
                }
            } else if image.frames.count == 1 || reduceMotion || !isVisible || scenePhase != .active {
                if let first = image.frames.first {
                    frameImage(first.image)
                }
            } else {
                TimelineView(.animation(minimumInterval: 1 / 30)) { context in
                    if let frame = image.frame(at: context.date) {
                        frameImage(frame.image)
                    }
                }
            }
        }
        .task(id: Request(source: source, firstFrameOnly: reduceMotion)) { await load() }
        .onScrollVisibilityChange(threshold: 0.1) { isVisible = $0 }
        .onAppear { isVisible = true }
        .onDisappear { isVisible = false }
    }

    @ViewBuilder
    private func frameImage(_ image: CGImage) -> some View {
        let view = Image(decorative: image, scale: 1).resizable()
        if contentMode == .fill {
            view.scaledToFill()
        } else {
            view.scaledToFit()
        }
    }

    private func load() async {
        let generation = UUID()
        loadGeneration = generation
        decodedImage = AnimatedImageDecoder.Result(frames: [])
        loadedSource = source
        loadFailed = false
        do {
            let result = try await AnimatedImageDecoder.shared.load(source, firstFrameOnly: reduceMotion)
            try Task.checkCancellation()
            guard loadGeneration == generation else { return }
            decodedImage = result
            if let image = result.frames.first?.image {
                onAspectRatioLoaded?(CGFloat(image.width) / CGFloat(image.height))
            }
        } catch {
            guard !Task.isCancelled, loadGeneration == generation else { return }
            loadFailed = true
        }
    }
}
