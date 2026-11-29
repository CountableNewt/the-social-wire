import Foundation

/// One of the viewer's `site.standard.publication` records that live updates can append to.
struct LiveArticlePublication: Identifiable, Hashable {
    let uri: String
    let name: String
    /// HTTPS origin and path without a trailing slash, as web's `siteUrl`.
    let url: String
    let host: LiveArticleHost

    var id: String { uri }

    /// pckt doesn't accept external editors, so web refuses to write to it.
    var isEditable: Bool { host != .pckt }

    init?(uri: String, record: [String: JSONValue]) {
        guard !uri.hasSuffix("/blento.self"),
              case .string(let rawName) = record["name"], !rawName.trimmingCharacters(in: .whitespaces).isEmpty,
              case .string(let rawURL) = record["url"], let parsed = URL(string: rawURL),
              parsed.scheme == "https", parsed.user == nil, parsed.query == nil, parsed.fragment == nil
        else { return nil }
        self.uri = uri
        name = rawName
        url = parsed.absoluteString.hasSuffix("/") ? String(parsed.absoluteString.dropLast()) : parsed.absoluteString
        host = LiveArticleHost.detect(record: record, url: parsed)
    }
}
