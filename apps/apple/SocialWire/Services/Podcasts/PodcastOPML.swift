import Foundation

/// OPML carries RSS subscriptions only. Private markers survive duplicate outlines and round trips.
enum PodcastOPML {
    static let maximumBytes = 2 * 1_024 * 1_024
    static let maximumFeeds = 5_000
    static let maximumPublicShows = 500

    struct Review {
        let feeds: [PodcastOPMLFeed]
        let duplicates: Int
        let unsupported: Int
    }

    static func normalizedURL(_ raw: String) -> String? {
        guard var parts = URLComponents(string: raw.trimmingCharacters(in: .whitespacesAndNewlines)),
              ["http", "https"].contains(parts.scheme?.lowercased()),
              let host = parts.host?.lowercased(), host.contains("."),
              parts.user == nil, parts.password == nil,
              !["localhost", "local", "internal", "invalid"].contains(host.split(separator: ".").last.map(String.init) ?? ""),
              host != "127.0.0.1", !host.hasPrefix("10."), !host.hasPrefix("192.168."),
              !host.hasPrefix("169.254."),
              !(host.hasPrefix("172.") && (16...31).contains(Int(host.split(separator: ".").dropFirst().first ?? "") ?? 0))
        else { return nil }
        parts.scheme = "https"
        parts.host = host
        parts.fragment = nil
        guard let url = parts.url?.absoluteString, url.utf8.count <= 4096 else { return nil }
        return url
    }

    static func looksPrivate(_ url: String) -> Bool {
        guard SkyreaderSubscriptions.safeURL(url), let parts = URLComponents(string: url) else { return true }
        return (parts.queryItems ?? []).contains {
            !["feed", "format"].contains($0.name.lowercased())
                || !["rss", "rss2", "atom", "rdf", "xml"].contains($0.value?.lowercased() ?? "")
        }
    }

    static func parse(_ data: Data) throws -> Review {
        guard data.count <= maximumBytes else { throw OPMLParserError.fileTooLarge }
        let delegate = OutlineDelegate()
        let parser = XMLParser(data: data)
        parser.delegate = delegate
        parser.shouldResolveExternalEntities = false
        guard parser.parse(), delegate.isOPML, delegate.hasBody, !delegate.hasDTD else { throw OPMLParserError.invalidDocument }
        guard !delegate.tooMany else {
            throw SocialWireError.badResponse(String(localized: "This file contains more than 5,000 feeds."))
        }
        guard !delegate.feeds.isEmpty else { throw OPMLParserError.noFeeds }
        return Review(feeds: delegate.feeds, duplicates: delegate.duplicates, unsupported: delegate.unsupported)
    }

    static func exportFeeds(_ subscriptions: [PodcastSubscription]) -> [PodcastOPMLFeed] {
        var feeds: [PodcastOPMLFeed] = []
        var indexes: [String: Int] = [:]
        for subscription in subscriptions {
            guard let url = normalizedURL(subscription.feedUrl) else { continue }
            let privateFeed = subscription.isPrivate || looksPrivate(url)
            if let index = indexes[url] {
                feeds[index].isPrivate = feeds[index].isPrivate || privateFeed
            } else {
                indexes[url] = feeds.count
                feeds.append(PodcastOPMLFeed(url: url, title: subscription.title, isPrivate: privateFeed))
            }
        }
        return feeds
    }

    static func xml(_ feeds: [PodcastOPMLFeed], includePrivate: Bool = false) -> Data {
        let outlines = feeds.filter { includePrivate || !$0.isPrivate }.map { feed in
            let marker = feed.isPrivate ? " private=\"true\"" : ""
            return "<outline type=\"rss\" text=\"\(escaped(feed.title))\" title=\"\(escaped(feed.title))\" xmlUrl=\"\(escaped(feed.url))\"\(marker)/>"
        }.joined(separator: "\n")
        return Data("""
        <?xml version="1.0" encoding="UTF-8"?>
        <opml version="2.0"><head><title>Podcast Subscriptions</title></head><body>
        \(outlines)
        </body></opml>
        """.utf8)
    }

    private static func escaped(_ text: String) -> String {
        text.replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "\"", with: "&quot;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
            .replacingOccurrences(of: "'", with: "&apos;")
    }

    private final class OutlineDelegate: NSObject, XMLParserDelegate {
        var feeds: [PodcastOPMLFeed] = []
        var duplicates = 0
        var unsupported = 0
        var isOPML = false
        var hasBody = false
        var hasDTD = false
        var tooMany = false
        private var indexes: [String: Int] = [:]
        private var depth = 0
        private var bodyDepth: Int?

        func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?,
                    qualifiedName qName: String?, attributes: [String: String] = [:]) {
            depth += 1
            if depth == 1 { isOPML = elementName.lowercased() == "opml" }
            if depth == 2, elementName.lowercased() == "body" {
                bodyDepth = depth
                hasBody = true
            }
            guard let bodyDepth, depth > bodyDepth, elementName.lowercased() == "outline" else { return }
            guard let raw = attributes["xmlUrl"] ?? attributes["xmlurl"] else { return }
            guard let url = PodcastOPML.normalizedURL(raw) else { unsupported += 1; return }
            let privateFeed = attributes["private"]?.lowercased() == "true" || attributes["private"] == "1"
                || PodcastOPML.looksPrivate(url)
            if let index = indexes[url] {
                duplicates += 1
                feeds[index].isPrivate = feeds[index].isPrivate || privateFeed
                return
            }
            guard feeds.count < PodcastOPML.maximumFeeds else { tooMany = true; return }
            let label = (attributes["title"] ?? attributes["text"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let title = label.isEmpty || label.contains("://") ? URL(string: url)?.host ?? "Podcast" : label
            indexes[url] = feeds.count
            feeds.append(PodcastOPMLFeed(url: url, title: title, isPrivate: privateFeed))
        }

        func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName qName: String?) {
            if depth == bodyDepth { bodyDepth = nil }
            depth -= 1
        }

        func parser(_ parser: XMLParser, foundInternalEntityDeclarationWithName name: String, value: String?) {
            hasDTD = true
            parser.abortParsing()
        }

        func parser(_ parser: XMLParser, foundExternalEntityDeclarationWithName name: String, publicID: String?, systemID: String?) {
            hasDTD = true
            parser.abortParsing()
        }
    }
}
