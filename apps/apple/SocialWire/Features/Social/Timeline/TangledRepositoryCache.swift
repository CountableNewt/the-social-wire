import Foundation
import CoreFoundation

struct TangledRepositoryMetadata: Sendable {
    let provider: String
    let repositoryDID: String?
    let owner: String
    let name: String
    let description: String?
    let topics: [String]
    var repositoryURI: String? = nil
    var branch: String? = nil
    var stars: Int? = nil
    var forks: Int? = nil
    var issues: Int? = nil
    var pulls: Int? = nil
    var languages: [Language] = []
    var latestCommit: LatestCommit? = nil
    var knot: String? = nil
    var spindle: String? = nil

    struct LatestCommit: Sendable {
        let sha: String
        let message: String
        let date: Date?
    }

    struct Language: Sendable {
        let name: String
        let fraction: Double
    }
}

actor TangledRepositoryCache {
    static let shared = TangledRepositoryCache()
    private var values: [URL: TangledRepositoryMetadata] = [:]
    private var baseValues: [URL: TangledRepositoryMetadata] = [:]
    private var tasks: [URL: Task<TangledRepositoryMetadata?, Never>] = [:]
    private var baseTasks: [URL: Task<TangledRepositoryMetadata?, Never>] = [:]
    private var languageTasks: [URL: Task<[TangledRepositoryMetadata.Language], Never>] = [:]
    private var languagesLoaded: Set<URL> = []
    private let baseLoader: @Sendable (URL) async -> TangledRepositoryMetadata?
    private let detailLoader: @Sendable (TangledRepositoryMetadata, URL) async -> TangledRepositoryMetadata
    private let languageLoader: @Sendable (TangledRepositoryMetadata) async -> [TangledRepositoryMetadata.Language]

    init(
        baseLoader: @escaping @Sendable (URL) async -> TangledRepositoryMetadata? = { await TangledRepositoryCache.load($0) },
        detailLoader: @escaping @Sendable (TangledRepositoryMetadata, URL) async -> TangledRepositoryMetadata = { await TangledRepositoryCache.enrich($0, url: $1) },
        languageLoader: @escaping @Sendable (TangledRepositoryMetadata) async -> [TangledRepositoryMetadata.Language] = { await TangledRepositoryCache.loadLanguages($0) }
    ) {
        self.baseLoader = baseLoader
        self.detailLoader = detailLoader
        self.languageLoader = languageLoader
    }

    func basicMetadata(for url: URL) async -> TangledRepositoryMetadata? {
        guard Self.reference(url) != nil else { return nil }
        if let value = values[url] ?? baseValues[url] { return value }
        if let task = baseTasks[url] { return await task.value }
        let task = Task { await baseLoader(url) }
        baseTasks[url] = task
        let value = await task.value
        baseTasks[url] = nil
        if let value { baseValues[url] = value }
        return value
    }

    /// Repository details without waiting for languages, which a slow knot can hold up for seconds.
    func metadata(for url: URL) async -> TangledRepositoryMetadata? {
        if let value = values[url] { return value }
        if let task = tasks[url] { return await task.value }
        let task = Task { [self] in
            guard let base = await basicMetadata(for: url) else { return nil as TangledRepositoryMetadata? }
            return await detailLoader(base, url)
        }
        tasks[url] = task
        let value = await task.value
        tasks[url] = nil
        if let value { values[url] = value }
        return value
    }

    /// Repository details plus the language breakdown, for views that display it.
    func metadataWithLanguages(for url: URL) async -> TangledRepositoryMetadata? {
        guard let details = await metadata(for: url) else { return nil }
        if languagesLoaded.contains(url) { return values[url] }
        let task = languageTasks[url] ?? Task { await languageLoader(details) }
        languageTasks[url] = task
        let languages = await task.value
        languageTasks[url] = nil
        languagesLoaded.insert(url)
        values[url]?.languages = languages
        return values[url]
    }

    static func reference(_ url: URL) -> (provider: String, owner: String, name: String)? {
        guard url.scheme?.lowercased() == "https",
              ["tangled.org", "www.tangled.org", "tangled.sh", "www.tangled.sh", "knotless.dev", "www.knotless.dev"].contains(url.host?.lowercased() ?? ""),
              url.user == nil, url.password == nil else { return nil }
        let parts = url.pathComponents.filter { $0 != "/" }
        guard (parts.count == 2 || (parts.count >= 4 && ["tree", "blob"].contains(parts[2]))),
              let rawOwner = parts[0].removingPercentEncoding,
              let name = parts[1].removingPercentEncoding else { return nil }
        let owner = rawOwner.hasPrefix("@") ? String(rawOwner.dropFirst()) : rawOwner
        let actorPattern = #"^(did:(plc|web):[a-zA-Z0-9._:%-]+|[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+)$"#
        let repoPattern = #"^[a-zA-Z0-9._-]{1,128}$"#
        guard owner.range(of: actorPattern, options: .regularExpression) != nil,
              name.range(of: repoPattern, options: .regularExpression) != nil,
              name.lowercased() != "strings" else { return nil }
        return (url.host?.lowercased().hasSuffix("knotless.dev") == true ? "Knotless" : "Tangled", owner, name)
    }

    private static func loadKnotless(reference: (provider: String, owner: String, name: String), did: String, branch: String?) async -> TangledRepositoryMetadata? {
        guard var components = URLComponents(string: "https://knotless.dev/xrpc/dev.knotless.getRepo") else { return nil }
        components.queryItems = [URLQueryItem(name: "repo", value: "at://\(did)/dev.knotless.repo/\(reference.name)")]
        guard let url = components.url,
              let (data, response) = try? await URLSession.shared.data(from: url),
              let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let name = object["name"] as? String, !name.isEmpty else { return nil }
        let owner = (object["owner"] as? [String: Any])?["handle"] as? String ?? reference.owner
        let repo = "at://\(did)/dev.knotless.repo/\(reference.name)"
        return TangledRepositoryMetadata(provider: "Knotless", repositoryDID: nil, owner: owner, name: name,
            description: object["description"] as? String, topics: [], repositoryURI: repo,
            branch: branch ?? (object["defaultBranch"] as? String),
            stars: count(object["starCount"]), forks: count(object["forkCount"]),
            issues: count(object["openIssues"]), pulls: count(object["openPulls"]))
    }

    private static func count(_ value: Any?) -> Int? {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
              number.doubleValue.isFinite, number.doubleValue >= 0,
              number.doubleValue <= Double(Int32.max), number.doubleValue.rounded() == number.doubleValue else { return nil }
        return number.intValue
    }

    static func languageShares(_ entries: [[String: Any]], totalSize: Double? = nil) -> [TangledRepositoryMetadata.Language] {
        let parsed: [(String, Double?, Double?)] = entries.compactMap { entry in
            guard let name = (entry["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
                  !name.isEmpty else { return nil }
            func positive(_ value: Any?) -> Double? {
                guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
                      number.doubleValue.isFinite, number.doubleValue > 0 else { return nil }
                return number.doubleValue
            }
            return (name, positive(entry["bytes"]) ?? positive(entry["size"]),
                    positive(entry["permille"]) ?? positive(entry["percentage"]).map { $0 * 10 })
        }
        let measured = parsed.reduce(0.0) { $0 + ($1.1 ?? 0) }
        let total = max(measured, totalSize.flatMap { $0.isFinite && $0 > 0 ? $0 : nil } ?? 0)
        let shares: [(String, Double)] = parsed.compactMap { name, bytes, permille in
            let fraction = total > 0 && total.isFinite ? bytes.map { $0 / total } : permille.map { $0 / 1000 }
            guard let fraction, fraction.isFinite, fraction > 0, fraction <= 1 else { return nil }
            return (name, fraction)
        }
        return shares.sorted { $0.1 > $1.1 }.prefix(6).map { .init(name: $0.0, fraction: $0.1) }
    }

    private static func knotlessTree(repo: String, branch: String?) async -> [TangledRepositoryMetadata.Language] {
        guard var components = URLComponents(string: "https://knotless.dev/xrpc/dev.knotless.getTree") else { return [] }
        components.queryItems = [URLQueryItem(name: "repo", value: repo)]
        if let branch, !branch.isEmpty { components.queryItems?.append(URLQueryItem(name: "ref", value: branch)) }
        guard let url = components.url else { return [] }
        var request = URLRequest(url: url)
        request.timeoutInterval = 8
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let languages = object["languages"] as? [[String: Any]] else { return [] }
        return languageShares(languages)
    }

    private static func knotlessLatestCommit(repo: String) async -> TangledRepositoryMetadata.LatestCommit? {
        guard var components = URLComponents(string: "https://knotless.dev/xrpc/dev.knotless.listCommits") else { return nil }
        components.queryItems = [URLQueryItem(name: "repo", value: repo), URLQueryItem(name: "limit", value: "1")]
        guard let url = components.url else { return nil }
        var request = URLRequest(url: url)
        request.timeoutInterval = 8
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let commit = (object["commits"] as? [[String: Any]])?.first,
              let sha = commit["sha"] as? String, !sha.isEmpty,
              let message = (commit["message"] as? String)?.components(separatedBy: .newlines).first,
              !message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        let date = (commit["committedAt"] as? String).flatMap { ISO8601DateFormatter().date(from: $0) }
        return .init(sha: sha, message: message, date: date)
    }

    private struct TangledDetails: Sendable {
        let knot: String?
        let branch: String?
        let spindle: String?
    }

    private final class RejectRedirects: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
        func urlSession(_ session: URLSession, task: URLSessionTask,
                        willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                        completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }

    // A repository can advertise any knot. Do not send requests to local or numeric hosts,
    // credentials, non-HTTPS origins, or an address supplied by a redirect.
    static func knotOrigin(_ raw: String) -> URL? {
        let candidate = raw.contains("://") ? raw : "https://\(raw)"
        guard let components = URLComponents(string: candidate),
              components.scheme?.lowercased() == "https", components.user == nil, components.password == nil,
              components.port == nil, let host = components.host?.lowercased(),
              host.contains("."), !host.hasSuffix(".local"), !host.hasSuffix(".localhost"),
              host.range(of: #"^[a-z0-9-]+(\.[a-z0-9-]+)+$"#, options: .regularExpression) != nil,
              host.range(of: #"^[0-9.]+$"#, options: .regularExpression) == nil else { return nil }
        var origin = URLComponents()
        origin.scheme = "https"
        origin.host = host
        return origin.url
    }

    private static func tangledDetails(repoURI: String) async -> TangledDetails? {
        guard var components = URLComponents(string: "https://api.tangled.org/xrpc/org.tangled.repo.getRepo") else { return nil }
        components.queryItems = [URLQueryItem(name: "repo", value: repoURI)]
        guard let url = components.url else { return nil }
        var request = URLRequest(url: url)
        request.timeoutInterval = 8
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        let value = object["value"] as? [String: Any]
        return TangledDetails(knot: object["knot"] as? String, branch: object["defaultBranch"] as? String,
                              spindle: value?["spindle"] as? String)
    }

    private static func tangledLanguages(knot: String?, repositoryDID: String, branch: String?) async -> [TangledRepositoryMetadata.Language] {
        guard let knot, let origin = knotOrigin(knot),
              var components = URLComponents(url: origin, resolvingAgainstBaseURL: false) else { return [] }
        components.path = "/xrpc/org.tangled.git.listLanguages"
        components.queryItems = [URLQueryItem(name: "repo", value: repositoryDID)]
        if let branch, !branch.isEmpty { components.queryItems?.append(URLQueryItem(name: "ref", value: branch)) }
        guard let url = components.url else { return [] }
        var request = URLRequest(url: url)
        request.timeoutInterval = 8
        guard let (data, response) = try? await URLSession.shared.data(for: request, delegate: RejectRedirects()),
              let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let languages = object["languages"] as? [[String: Any]] else { return [] }
        return languageShares(languages, totalSize: (object["totalSize"] as? NSNumber)?.doubleValue)
    }

    static func patchDetails(knot: String, repositoryDID: String, ticket: String) async -> (branch: String?, count: Int?) {
        guard let origin = knotOrigin(knot),
              var components = URLComponents(url: origin, resolvingAgainstBaseURL: false) else { return (nil, nil) }
        components.path = "/xrpc/com.atproto.repo.listRecords"
        components.queryItems = [URLQueryItem(name: "repo", value: repositoryDID),
                                 URLQueryItem(name: "collection", value: "org.tangled.review.patch"),
                                 URLQueryItem(name: "limit", value: "50")]
        guard let url = components.url else { return (nil, nil) }
        var request = URLRequest(url: url)
        request.timeoutInterval = 8
        guard let (data, response) = try? await URLSession.shared.data(for: request, delegate: RejectRedirects()),
              let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let records = object["records"] as? [[String: Any]] else { return (nil, nil) }
        let matching = records.compactMap { $0["value"] as? [String: Any] }.filter { $0["ticket"] as? String == ticket }
        let branch = (matching.first?["source"] as? [String: Any])?["branch"] as? String
        return (branch, object["cursor"] == nil ? matching.count : nil)
    }

    private static func tangledCount(_ method: String, repositoryDID: String) async -> Int? {
        guard var components = URLComponents(string: "https://api.tangled.org/xrpc/\(method)") else { return nil }
        components.queryItems = [URLQueryItem(name: "subject", value: repositoryDID), URLQueryItem(name: "limit", value: "1")]
        guard let url = components.url else { return nil }
        var request = URLRequest(url: url)
        request.timeoutInterval = 8
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        // A single returned item is not a total: omit the count if the server does not supply one.
        return count(object["total"])
    }

    private static func load(_ url: URL) async -> TangledRepositoryMetadata? {
        guard let reference = reference(url),
              let did = try? await ATProtoPublicRepository.resolveDID(for: reference.owner) else { return nil }
        let parts = url.pathComponents.filter { $0 != "/" }
        let requestedBranch = parts.count >= 4 && ["tree", "blob"].contains(parts[2]) ? parts[3] : nil
        if reference.provider == "Knotless" {
            return await loadKnotless(reference: reference, did: did, branch: requestedBranch)
        }
        var cursor: String?
        for _ in 0..<3 {
            guard var components = URLComponents(string: "https://api.tangled.org/xrpc/org.tangled.repo.listRepos") else { return nil }
            components.queryItems = [URLQueryItem(name: "subject", value: did), URLQueryItem(name: "limit", value: "50")]
            if let cursor { components.queryItems?.append(URLQueryItem(name: "cursor", value: cursor)) }
            guard let requestURL = components.url,
                  let (data, response) = try? await URLSession.shared.data(from: requestURL),
                  let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let items = object["items"] as? [[String: Any]] else { return nil }
            for item in items {
                guard let value = item["value"] as? [String: Any],
                      let declaration = value["declaration"] as? [String: Any],
                      let name = declaration["name"] as? String,
                      name.caseInsensitiveCompare(reference.name) == .orderedSame else { continue }
                var seen: Set<String> = []
                let topics = (value["topics"] as? [String] ?? [])
                    .filter { !$0.isEmpty && seen.insert($0).inserted }
                let repositoryDID = (item["uri"] as? String).flatMap { uri -> String? in
                    guard uri.hasPrefix("at://") else { return nil }
                    return uri.dropFirst(5).split(separator: "/").first.map(String.init)
                }
                return TangledRepositoryMetadata(provider: "Tangled", repositoryDID: repositoryDID, owner: reference.owner, name: name,
                    description: value["description"] as? String, topics: Array(topics.prefix(6)),
                    repositoryURI: item["uri"] as? String, branch: requestedBranch)
            }
            guard let next = object["cursor"] as? String, !next.isEmpty, next != cursor else { break }
            cursor = next
        }
        return nil
    }
    private static func enrich(_ base: TangledRepositoryMetadata, url: URL) async -> TangledRepositoryMetadata {
        var metadata = base
        if base.provider == "Knotless", let repo = base.repositoryURI {
            metadata.latestCommit = await knotlessLatestCommit(repo: repo)
        } else if let did = base.repositoryDID, let repo = base.repositoryURI {
            async let detail = tangledDetails(repoURI: repo)
            async let stars = tangledCount("org.tangled.feed.listStars", repositoryDID: did)
            async let issues = tangledCount("org.tangled.repo.listIssues", repositoryDID: did)
            async let pulls = tangledCount("org.tangled.repo.listPulls", repositoryDID: did)
            let details = await detail
            (metadata.stars, metadata.issues, metadata.pulls) = await (stars, issues, pulls)
            metadata.branch = base.branch ?? details?.branch
            metadata.knot = details?.knot
            metadata.spindle = details?.spindle
        }
        return metadata
    }

    private static func loadLanguages(_ metadata: TangledRepositoryMetadata) async -> [TangledRepositoryMetadata.Language] {
        if metadata.provider == "Knotless" {
            guard let repo = metadata.repositoryURI else { return [] }
            return await knotlessTree(repo: repo, branch: metadata.branch)
        }
        guard let did = metadata.repositoryDID else { return [] }
        return await tangledLanguages(knot: metadata.knot, repositoryDID: did, branch: metadata.branch)
    }
}
