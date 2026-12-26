import Foundation
import ReadStateCore

@MainActor
struct ArticlePublicationReader {
    let xrpc: XRPCClient

    func publications(viewer: String) async throws -> [ArticlePublication] {
        var cursor: String?
        var cursors = Set<String>()
        var result: [ArticlePublication] = []
        repeat {
            guard xrpc.currentViewerDID == viewer else { throw ReadStateSyncFailure.accountChanged }
            let page: ListRecordsResponse<JSONValue> = try await xrpc.listRecords(
                repo: viewer, collection: "site.standard.publication", cursor: cursor, authorized: true
            )
            guard xrpc.currentViewerDID == viewer else { throw ReadStateSyncFailure.accountChanged }
            for record in page.records {
                let prefix = "at://\(viewer)/site.standard.publication/"
                guard record.uri.hasPrefix(prefix), !record.uri.dropFirst(prefix.count).isEmpty,
                      let fields = record.value.object,
                      fields["$type"] == .string("site.standard.publication"),
                      let name = fields["name"]?.string, !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                      let raw = fields["url"]?.string, let url = URL(string: raw),
                      let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
                      components.scheme?.lowercased() == "https", components.host != nil,
                      components.user == nil, components.password == nil,
                      components.query == nil, components.fragment == nil else {
                    throw SocialWireError.badResponse("A Publication Could Not Be Verified.")
                }
                if record.uri.hasSuffix("/blento.self") { continue }
                let host = components.host?.lowercased() ?? ""
                let theme = fields["theme"].map { String(describing: $0).lowercased() } ?? ""
                let pckt = host == "pckt.blog" || host.hasSuffix(".pckt.blog") || theme.contains("pckt")
                let unsupported = ["leaflet", "offprint", "pckt"].contains { hint in
                    theme.contains(hint) || host == "\(hint).pub" || host.hasSuffix(".\(hint).pub")
                        || host == "\(hint).app" || host.hasSuffix(".\(hint).app")
                        || host == "\(hint).blog" || host.hasSuffix(".\(hint).blog")
                }
                result.append(ArticlePublication(id: record.uri, name: name, url: url,
                                                 isExternalEditingSupported: !pckt,
                                                 supportsMarkdownPublishing: !unsupported))
            }
            cursor = page.cursor
            if let cursor, !cursors.insert(cursor).inserted {
                throw SocialWireError.badResponse("Publication Pagination Did Not Advance.")
            }
        } while cursor != nil
        return result
    }
}
