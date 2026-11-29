import Foundation

/// The publishing platform behind a standard.site publication, which decides the native
/// content format an update is appended in. Mirrors web `articlePublicationHost`.
enum LiveArticleHost: String {
    case leaflet, markpub, offprint, pckt, unknown

    static func detect(record: [String: JSONValue], url: URL) -> LiveArticleHost {
        let theme: String = {
            guard let value = record["theme"], let data = try? JSONEncoder().encode(value) else { return "" }
            return String(decoding: data, as: UTF8.self).lowercased()
        }()
        for host in [LiveArticleHost.leaflet, .markpub, .offprint, .pckt] where theme.contains(host.rawValue) { return host }
        let hostname = url.host()?.lowercased() ?? ""
        let domains: [(LiveArticleHost, String)] = [(.leaflet, "leaflet.pub"), (.offprint, "offprint.app"), (.markpub, "markpub.at"), (.pckt, "pckt.blog")]
        for (host, domain) in domains where hostname == domain || hostname.hasSuffix(".\(domain)") { return host }
        return .unknown
    }
}
