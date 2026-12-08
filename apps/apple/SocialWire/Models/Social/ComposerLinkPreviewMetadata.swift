import Foundation

/// `app.thesocialwire.publication.getLinkPreview` output. Verified Standard.site
/// articles carry `documentUri`, and their title/description come from that record.
struct ComposerLinkPreviewMetadata: Decodable, Equatable, Sendable {
    let url: URL
    let title: String?
    let description: String?
    let image: URL?
    let siteName: String?
    let documentUri: String?

    /// Only HTTPS images may become card thumbnails.
    var secureImage: URL? {
        image?.scheme?.lowercased() == "https" ? image : nil
    }
}
