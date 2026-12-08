import Feeds
import Foundation

/// Builds composer link cards from AppView `getLinkPreview` metadata, matching
/// the web composer. The AppView reads the page and prefers verified
/// Standard.site record text; the app only downloads and sizes the thumbnail.
enum ComposerLinkPreviewResolver {
    nonisolated static func resolve(_ url: URL, metadata: ComposerLinkPreviewMetadata) async -> ComposerLinkPreview {
        let title = metadata.title.flatMap { $0.isEmpty ? nil : $0 } ?? url.host() ?? url.absoluteString
        let description = metadata.description ?? ""
        let thumbnailURL = metadata.secureImage
        let thumbnail: (data: Data, mimeType: String)?
        if let thumbnailURL {
            thumbnail = await loadThumbnail(from: thumbnailURL)
        } else {
            thumbnail = nil
        }

        return ComposerLinkPreview(
            embed: TimelineExternalEmbed(
                uri: url,
                title: title,
                description: description,
                thumbnailURL: thumbnailURL
            ),
            attachment: PostExternalAttachment(
                uri: url,
                title: title,
                description: description,
                thumbnailData: thumbnail?.data,
                thumbnailMimeType: thumbnail?.mimeType
            )
        )
    }

    // Downloads up to 10 MB (matching the web image proxy) and re-encodes to the
    // 1 MB card limit rather than dropping large publisher og:images.
    private nonisolated static let maximumThumbnailSourceByteCount = 10_000_000

    private nonisolated static func loadThumbnail(from url: URL) async -> (data: Data, mimeType: String)? {
        guard url.scheme?.lowercased() == "https",
              let (data, response) = try? await URLSession.shared.data(from: url),
              data.count <= maximumThumbnailSourceByteCount,
              let httpResponse = response as? HTTPURLResponse,
              200..<300 ~= httpResponse.statusCode,
              let mimeType = httpResponse.mimeType,
              mimeType.hasPrefix("image/") else { return nil }
        return ComposerImageProcessor.prepareCardThumbnail(data, mimeType: mimeType)
    }
}
