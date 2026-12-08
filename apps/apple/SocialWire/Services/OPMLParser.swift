import Foundation
#if !canImport(Darwin)
import FoundationXML
#endif

enum OPMLParserError: LocalizedError, Equatable {
    case fileTooLarge
    case invalidDocument
    case noFeeds

    var errorDescription: String? {
        switch self {
        case .fileTooLarge:
            "Choose an OPML file smaller than 2 MB."
        case .invalidDocument:
            "This file is not valid OPML."
        case .noFeeds:
            "No RSS or Atom feeds were found in this file."
        }
    }
}

enum OPMLParser {
    static let maximumBytes = 2 * 1_024 * 1_024

    static func parse(_ data: Data) throws -> [OPMLFeed] {
        guard data.count <= maximumBytes else { throw OPMLParserError.fileTooLarge }

        let delegate = OutlineDelegate()
        let parser = XMLParser(data: data)
        parser.delegate = delegate
        parser.shouldResolveExternalEntities = false
        guard parser.parse() else { throw OPMLParserError.invalidDocument }

        var seen = Set<String>()
        let feeds = delegate.feeds.filter { seen.insert($0.feedURL).inserted }
        guard !feeds.isEmpty else { throw OPMLParserError.noFeeds }
        return feeds
    }

    static func normalizeFeedURL(_ raw: String) -> String? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard SkyreaderSubscriptions.safeURL(trimmed) else { return nil }
        let candidate = PublicURLNormalizer.normalizeHttpURLToHTTPS(trimmed)
        guard SkyreaderSubscriptions.safeURL(candidate), var components = URLComponents(string: candidate),
              let scheme = components.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              components.host != nil
        else { return nil }
        components.scheme = scheme
        components.host = components.host?.lowercased()
        components.fragment = nil
        return components.url?.absoluteString
    }

    private final class OutlineDelegate: NSObject, XMLParserDelegate {
        var feeds: [OPMLFeed] = []
        private var groups: [String?] = []

        func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName qName: String?) {
            if elementName.caseInsensitiveCompare("outline") == .orderedSame { _ = groups.popLast() }
        }

        func parser(
            _ parser: XMLParser,
            didStartElement elementName: String,
            namespaceURI: String?,
            qualifiedName qName: String?,
            attributes attributeDict: [String: String] = [:]
        ) {
            guard elementName.caseInsensitiveCompare("outline") == .orderedSame else { return }
            let title = (attributeDict["title"] ?? attributeDict["text"])?.trimmingCharacters(in: .whitespacesAndNewlines)
            let rawURL = attributeDict["xmlUrl"] ?? attributeDict["xmlurl"]
            groups.append(rawURL == nil && title?.isEmpty == false ? title : nil)
            guard let rawURL, let feedURL = OPMLParser.normalizeFeedURL(rawURL) else { return }
            var category = ""
            for scalar in groups.compactMap({ $0 }).joined(separator: " / ").unicodeScalars {
                guard category.utf8.count + scalar.utf8.count <= 128 else { break }
                category.unicodeScalars.append(scalar)
            }
            let siteURL = (attributeDict["htmlUrl"] ?? attributeDict["htmlurl"])
                .flatMap(OPMLParser.normalizeFeedURL)
            feeds.append(
                OPMLFeed(
                    title: title?.isEmpty == false ? title! : URL(string: feedURL)?.host ?? "RSS Feed",
                    feedURL: feedURL,
                    siteURL: siteURL, category: category.isEmpty ? nil : category
                )
            )
        }
    }
}
