import Foundation

struct PublishedArticleEdit: Equatable {
    var title: String
    var excerpt: String
    var path: String
    var tags: String
    var markdown: String?

    init(_ article: PublishedArticle) {
        title = article.title
        excerpt = article.fields["description"]?.string ?? ""
        path = article.fields["path"]?.string ?? ""
        tags = article.fields["tags"]?.array?.compactMap(\.string).joined(separator: ", ") ?? ""
        markdown = article.editableMarkdown
    }

    func record(for article: PublishedArticle, now: Date) throws -> JSONValue {
        guard article.canEdit else { throw SocialWireError.badResponse("This publication cannot be edited here.") }
        let original = PublishedArticleEdit(article)
        var fields = article.fields
        let title = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let description = excerpt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty, title.count <= 500, title.utf8.count <= 5000,
              description.count <= 3000, description.utf8.count <= 30000 else {
            throw SocialWireError.badResponse("Use a title of 1–500 characters and an excerpt of up to 3,000 characters.")
        }
        fields["title"] = .string(title)
        if original.excerpt != excerpt {
            fields["description"] = description.isEmpty ? nil : .string(description)
        }
        if original.path != path {
            let raw = path.trimmingCharacters(in: .whitespacesAndNewlines)
            let relative = String(raw.drop(while: { $0 == "/" }))
            guard !relative.isEmpty, let decoded = relative.removingPercentEncoding,
                  !decoded.contains(where: { $0.isWhitespace || $0.isNewline || "?#\\".contains($0) }),
                  !decoded.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains),
                  !decoded.split(separator: "/").contains(where: { $0 == ".." || $0 == "." }) else {
                throw SocialWireError.badResponse("Enter a relative path without spaces, query parameters, or traversal.")
            }
            if article.requiresWrapper {
                let recordKey = article.id.split(separator: "/").last.map(String.init) ?? ""
                let prefix = "a/\(recordKey)-"
                let slug = relative.hasPrefix(prefix) ? String(relative.dropFirst(prefix.count)) : relative
                let normalized = slug.replacingOccurrences(of: "[^a-zA-Z0-9-]+", with: "-", options: .regularExpression)
                fields["path"] = .string("/" + prefix + normalized)
            } else {
                fields["path"] = .string("/" + relative)
            }
        }
        if original.tags != tags {
            var seen = Set<String>()
            let values = tags.split(separator: ",").map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty && seen.insert($0).inserted }
            guard values.allSatisfy({ $0.count <= 128 && $0.utf8.count <= 1280 }) else {
                throw SocialWireError.badResponse("Keep each tag under 129 characters.")
            }
            fields["tags"] = values.isEmpty ? nil : .array(values.map(JSONValue.string))
        }
        if markdown != original.markdown {
            guard original.markdown != nil, let markdown, !markdown.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  !markdown.contains("article-asset://"), markdown.utf8.count <= 100 * 1024,
                  var content = fields["content"]?.object,
                  var text = content["text"]?.object else {
                throw SocialWireError.badResponse("Use nonempty inline Markdown up to 100 KB with published image links.")
            }
            text["markdown"] = .string(markdown)
            content["text"] = .object(text)
            fields["content"] = .object(content)
            let plain = try? AttributedString(markdown: markdown, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))
            fields["textContent"] = .string(plain.map { String($0.characters) } ?? markdown)
        }
        fields["updatedAt"] = .string(now.ISO8601Format())
        return .object(fields)
    }
}
