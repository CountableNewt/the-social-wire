import Foundation

struct DiscoveredPublication: Identifiable, Codable, Equatable, Sendable {
    var publicationId: String
    var subscriptionPublicationId: String?
    var subscriptionRecordUris: [String]?
    var authorDid: String
    var authorHandle: String
    var title: String
    var iconUrl: String?
    var avatarUrl: String?
    var publicationSiteUrls: [String] = []
    var discoveredAt: String

    var id: String { publicationId }

    var rssSubscriptionSources: [String] {
        guard publicationId.hasPrefix("rss:") else { return [] }
        return (subscriptionRecordUris ?? subscriptionPublicationId.map { [$0] } ?? [])
            .filter { $0.contains("/app.skyreader.feed.subscription/") }
    }

    static func rssSourceLabel(_ uri: String) -> String {
        if uri.hasPrefix("at://") { return "Public" }
        return uri.contains("/app.skyreader.space.subscriptions/self/") ? "Skyreader Private" : "Social Wire Private"
    }

    /// Publication icon first, then author avatar, then site favicon fallbacks.
    var displayImageURLs: [URL] {
        var urls: [URL] = []
        var seen = Set<String>()

        func appendCandidate(_ raw: String?) {
            guard let raw = raw?.trimmingCharacters(in: .whitespacesAndNewlines),
                  !raw.isEmpty,
                  !PublicURLNormalizer.isBridgySyncGetBlobURL(raw)
            else { return }
            let normalized = PublicURLNormalizer.normalizeHttpURLToHTTPS(raw)
            guard let url = URL(string: normalized), seen.insert(url.absoluteString).inserted else { return }
            urls.append(url)
        }

        appendCandidate(iconUrl)
        appendCandidate(avatarUrl)
        for site in publicationSiteUrls {
            appendCandidate(PublicationSiteFavicon.url(for: site))
        }
        return urls
    }

    /// Primary display image URL for simple single-URL consumers.
    var displayImageURL: URL? {
        displayImageURLs.first
    }
}
