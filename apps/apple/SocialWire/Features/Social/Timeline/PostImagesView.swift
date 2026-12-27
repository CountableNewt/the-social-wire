import Feeds
import SwiftData
import SwiftUI

struct PostImagesView: View {
    let images: [TimelineImage]
    var opensFullSize = true

    @State private var selectedImageID: TimelineImage.ID?
    @State private var loadedAspectRatios: [TimelineImage.ID: CGFloat] = [:]
    @Query private var settings: [AppSettings]

    var body: some View {
        PhotoCollectionView(items: images, fullWidthAspectRatio: imageAspectRatio) { image in
            imageTile(image)
        }
        .socialMediaViewer(isPresented: fullScreenViewerBinding) {
            if let selectedImageID {
                FullScreenImageViewer(
                    images: images,
                    selectedImageID: selectedImageID
                )
            }
        }
    }

    @ViewBuilder
    private func imageTile(_ image: TimelineImage) -> some View {
        if opensFullSize {
            postImage(image)
                .contentShape(.rect)
                .onTapGesture { openViewer(for: image) }
                .accessibilityAddTraits(.isButton)
                .accessibilityAction { openViewer(for: image) }
                .accessibilityHint("Opens the full-size image")
                .overlay(alignment: .bottomTrailing) {
                    if !image.altText.isEmpty || allowsViewerGeneration {
                        altTextBadge(for: image)
                            .padding(8)
                    }
                }
        } else {
            postImage(image)
                .overlay(alignment: .bottomTrailing) {
                    if !image.altText.isEmpty || allowsViewerGeneration {
                        altTextBadge(for: image)
                            .padding(8)
                    }
                }
        }
    }

    private func altTextBadge(for image: TimelineImage) -> some View {
        Button {
            openViewer(for: image)
        } label: {
            AltTextBadge(hasAltText: !image.altText.isEmpty)
        }
        .buttonStyle(.plain)
    }

    static func aspectRatio(for image: TimelineImage, loadedRatio: CGFloat? = nil) -> CGFloat {
        // The server dimensions reserve the final height before decoding finishes.
        // Downsampled thumbnails can differ by a pixel; do not reflow a feed for that.
        if let width = image.width, let height = image.height, width > 0, height > 0 {
            return CGFloat(width) / CGFloat(height)
        }
        if let loadedRatio, loadedRatio.isFinite, loadedRatio > 0 { return loadedRatio }
        return 1
    }

    private func imageAspectRatio(_ image: TimelineImage) -> CGFloat? {
        Self.aspectRatio(for: image, loadedRatio: loadedAspectRatios[image.id])
    }

    private func postImage(_ image: TimelineImage) -> some View {
        PostImageView(image: image, displayAspectRatio: imageAspectRatio(image)) { ratio in
            guard ratio.isFinite, ratio > 0 else { return }
            guard image.width == nil || image.height == nil || (image.width ?? 0) <= 0 || (image.height ?? 0) <= 0,
                  loadedAspectRatios[image.id] != ratio else { return }
            loadedAspectRatios[image.id] = ratio
        }
    }

    private func openViewer(for image: TimelineImage) {
        selectedImageID = image.id
    }

    private var allowsViewerGeneration: Bool {
        settings.first?.allowsViewerAltTextGeneration ?? true
    }

    private var fullScreenViewerBinding: Binding<Bool> {
        Binding(
            get: { selectedImageID != nil },
            set: { if !$0 { selectedImageID = nil } }
        )
    }
}
