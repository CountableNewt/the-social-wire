import Foundation

actor StandardSiteArticleCache {
    private let lookup: StandardSiteMetadataModel.ArticleLookup
    private var values: [URL: StandardSiteSocialEmbed] = [:]
    private var tasks: [URL: Task<StandardSiteSocialEmbed?, Error>] = [:]

    init(lookup: @escaping StandardSiteMetadataModel.ArticleLookup) {
        self.lookup = lookup
    }

    func article(for url: URL) async throws -> StandardSiteSocialEmbed? {
        if let value = values[url] { return value }
        if let task = tasks[url] { return try await task.value }
        let task = Task { try await lookup(url) }
        tasks[url] = task
        defer { tasks[url] = nil }
        let value = try await task.value
        if let value { values[url] = value }
        return value
    }
}
