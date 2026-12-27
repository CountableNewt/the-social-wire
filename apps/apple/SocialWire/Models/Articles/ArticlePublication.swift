import Foundation

struct ArticlePublication: Identifiable {
    let id: String
    let name: String
    let url: URL
    let isExternalEditingSupported: Bool
    let supportsMarkdownPublishing: Bool
}
