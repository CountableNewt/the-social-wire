import Foundation

struct PublishedArticle: Identifiable {
    static let document = "site.standard.document"
    static let publication = "site.standard.publication"
    static let wrapper = "app.offprint.document.article"

    let documentRecord: RepoRecord<JSONValue>
    let publicationRecord: RepoRecord<JSONValue>?

    var id: String { documentRecord.uri }
    var fields: [String: JSONValue] { documentRecord.value.object ?? [:] }
    var title: String { fields["title"]?.string ?? "Untitled Article" }
    var publishedAt: String { fields["publishedAt"]?.string ?? "" }
    var publicationName: String {
        publicationRecord?.value.object?["name"]?.string ?? fields["site"]?.string ?? "Unknown Publication"
    }

    private var host: String {
        let publication = publicationRecord?.value.object
        let host = publication?["url"]?.string.flatMap { URL(string: $0)?.host?.lowercased() } ?? ""
        let theme = publication?["theme"].map { String(describing: $0).lowercased() } ?? ""
        for (name, domain) in [("pckt", "pckt.blog"), ("leaflet", "leaflet.pub"), ("offprint", "offprint.app")] {
            if theme.contains(name) || host == domain || host.hasSuffix("." + domain) { return name }
        }
        return "generic"
    }

    var requiresWrapper: Bool { host == "offprint" }
    var canDelete: Bool { host != "pckt" }
    var canEdit: Bool {
        guard canDelete, let publicationRecord,
              publicationRecord.uri == fields["site"]?.string,
              let raw = publicationRecord.value.object?["url"]?.string,
              let url = URLComponents(string: raw), url.scheme?.lowercased() == "https",
              url.host?.isEmpty == false, url.user == nil, url.password == nil,
              url.query == nil, url.fragment == nil else { return false }
        return true
    }

    var editableMarkdown: String? {
        guard canEdit, host == "generic", let content = fields["content"]?.object,
              content["$type"] == .string("at.markpub.markdown"),
              let text = content["text"]?.object, text["textBlob"] == nil else { return nil }
        return text["markdown"]?.string
    }

    static func key(_ record: RepoRecord<JSONValue>, viewer: String, collection: String) throws -> String {
        let prefix = "at://\(viewer)/\(collection)/"
        let key = String(record.uri.dropFirst(prefix.count))
        guard record.uri.hasPrefix(prefix), (1...512).contains(key.utf8.count), key != ".", key != "..",
              key.range(of: "[^a-zA-Z0-9._~:-]", options: .regularExpression) == nil,
              record.cid?.isEmpty == false, record.value.object?["$type"] == .string(collection) else {
            throw SocialWireError.badResponse("This record could not be verified for your account.")
        }
        return key
    }
}
