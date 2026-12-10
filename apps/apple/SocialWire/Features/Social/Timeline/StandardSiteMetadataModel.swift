import Feeds
import Foundation

enum StandardSiteMetadataModel {
    typealias Metadata = StandardSiteEmbedMetadata
    typealias ArticleLookup = @Sendable (URL) async throws -> StandardSiteSocialEmbed?

    enum Resolution: Sendable {
        case standardSite(Metadata)
        case ordinaryLink
        case unavailable
    }

    /// Only the AppView verifies article identity. Profile enrichment may fail independently.
    static func classify(
        articleURL: URL,
        article: ArticleLookup,
        profile: @Sendable (String) async throws -> Data
    ) async -> Resolution {
        do {
            guard let verified = try await article(articleURL) else { return .ordinaryLink }
            let author = try? JSONDecoder().decode(AuthorProfile.self, from: await profile(verified.authorDid))
            return .standardSite(Metadata(
                publicationName: verified.publicationName,
                publicationURL: verified.publicationUrl,
                publicationURI: verified.publicationUri,
                documentURI: verified.documentUri,
                logoURL: verified.publicationIconUrl,
                authorName: author?.displayName ?? author?.handle,
                authorAvatarURL: author?.avatar
            ))
        } catch {
            return .unavailable
        }
    }

    private struct AuthorProfile: Decodable {
        let displayName: String?
        let handle: String?
        let avatar: URL?
    }
}
