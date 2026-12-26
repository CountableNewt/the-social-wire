import CoreFoundation
import Foundation

struct ForgeDetailMetadata: Sendable {
    let provider: String
    let kind: Kind
    let heading: String
    let title: String
    let description: String?
    let status: String?
    var author: String? = nil
    var additions: Int? = nil
    var deletions: Int? = nil
    var changedFiles: Int? = nil
    var diffFile: String? = nil
    var diffLines: [DiffLine] = []
    var ticketNumber: String? = nil
    var commentCount: Int? = nil
    var labels: [String] = []
    var sourceBranch: String? = nil
    var targetBranch: String? = nil
    var roundCount: Int? = nil
    var createdAt: Date? = nil
    var spindle: String? = nil
    var avatarURL: URL? = nil
    var websiteURL: URL? = nil
    var location: String? = nil
    var pronouns: String? = nil
    var repositoryCount: Int? = nil
    var stringCount: Int? = nil
    var followerCount: Int? = nil
    var followingCount: Int? = nil
    var pinnedRepositories: [PinnedRepository] = []

    struct PinnedRepository: Sendable {
        let name: String
        let description: String?
        let url: URL
    }

    struct DiffLine: Sendable {
        let kind: String
        let text: String
    }

    enum Kind: Sendable {
        case issue, pull, commit, profile, pipeline
    }
}

actor ForgeDetailCache {
    static let shared = ForgeDetailCache()
    private var values: [URL: ForgeDetailMetadata] = [:]
    private var pending: [URL: Task<ForgeDetailMetadata?, Never>] = [:]

    struct Reference: Sendable {
        let provider: String
        let owner: String
        let repository: String?
        let kind: ForgeDetailMetadata.Kind
        let author: String?
        let key: String?
    }

    func metadata(for url: URL) async -> ForgeDetailMetadata? {
        guard let reference = Self.reference(url) else { return nil }
        if let value = values[url] { return value }
        if let task = pending[url] { return await task.value }
        let task = Task { await Self.load(reference) }
        pending[url] = task
        let result = await task.value
        pending[url] = nil
        if let result { values[url] = result }
        return result
    }

    nonisolated static func reference(_ url: URL) -> Reference? {
        guard url.scheme?.lowercased() == "https", url.user == nil, url.password == nil,
              ["knotless.dev", "www.knotless.dev", "tangled.org", "www.tangled.org", "tangled.sh", "www.tangled.sh"].contains(url.host?.lowercased() ?? "") else { return nil }
        let provider = url.host?.lowercased().hasSuffix("knotless.dev") == true ? "Knotless" : "Tangled"
        let raw = url.pathComponents.filter { $0 != "/" }
        let parts = raw.compactMap { $0.removingPercentEncoding }
        guard parts.count == raw.count, let first = parts.first else { return nil }
        func actor(_ value: String) -> String? {
            let result = value.hasPrefix("@") ? String(value.dropFirst()) : value
            return result.range(of: #"^(did:(plc|web):[a-zA-Z0-9._:%-]+|[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+)$"#, options: .regularExpression) == nil ? nil : result
        }
        guard let owner = actor(first) else { return nil }
        if parts.count == 1 { return Reference(provider: provider, owner: owner, repository: nil, kind: .profile, author: nil, key: nil) }
        guard parts.count >= 3, parts[1].range(of: #"^[a-zA-Z0-9._-]{1,128}$"#, options: .regularExpression) != nil else { return nil }
        if parts.count == 4, parts[2] == "commit",
           parts[3].range(of: #"^[a-fA-F0-9]{7,40}$"#, options: .regularExpression) != nil {
            return Reference(provider: provider, owner: owner, repository: parts[1], kind: .commit, author: nil, key: parts[3])
        }
        if provider == "Tangled" {
            if parts[2] == "pipelines", parts.count == 3 || parts.count == 4 {
                let key = parts.count == 4 ? parts[3] : nil
                if let key, key.range(of: #"^[a-zA-Z0-9._~:-]{1,128}$"#, options: .regularExpression) == nil { return nil }
                return Reference(provider: provider, owner: owner, repository: parts[1], kind: .pipeline, author: nil, key: key)
            }
            guard parts.count == 4, ["issues", "pulls"].contains(parts[2]),
                  parts[3].range(of: #"^[0-9]{1,12}$"#, options: .regularExpression) != nil else { return nil }
            return Reference(provider: provider, owner: owner, repository: parts[1], kind: parts[2] == "issues" ? .issue : .pull, author: nil, key: parts[3])
        }
        guard parts.count == 5, let author = actor(parts[3]),
              parts[4].range(of: #"^[a-zA-Z0-9._~:-]{1,128}$"#, options: .regularExpression) != nil else { return nil }
        let kind: ForgeDetailMetadata.Kind
        switch parts[2] {
        case "issue": kind = .issue
        case "pull": kind = .pull
        default: return nil
        }
        return Reference(provider: provider, owner: owner, repository: parts[1], kind: kind, author: author, key: parts[4])
    }

    private static func load(_ reference: Reference) async -> ForgeDetailMetadata? {
        guard let ownerDID = try? await ATProtoPublicRepository.resolveDID(for: reference.owner) else { return nil }
        if reference.provider == "Tangled" {
            return await loadTangled(reference, ownerDID: ownerDID)
        }
        if case .profile = reference.kind {
            guard let object = await request(method: "dev.knotless.getProfile", query: ["actor": ownerDID]) else { return nil }
            let title = object["displayName"] as? String ?? object["handle"] as? String ?? reference.owner
            var result = ForgeDetailMetadata(provider: "Knotless", kind: .profile, heading: "@\(object["handle"] as? String ?? reference.owner)",
                                       title: title, description: object["description"] as? String, status: nil)
            result.avatarURL = Self.httpsURL(object["avatar"] as? String)
            result.websiteURL = (object["links"] as? [[String: Any]])?.compactMap { Self.httpsURL($0["url"] as? String) }.first
            result.followerCount = Self.commentCount(object["followersCount"])
            result.followingCount = Self.commentCount(object["followsCount"])
            if let data = try? await ATProtoPublicRepository.listRecords(parameters: ["repo": ownerDID, "collection": "dev.knotless.repo", "limit": "20"]),
               let records = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["records"] as? [[String: Any]] {
                let response = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
                if response?["cursor"] == nil { result.repositoryCount = records.count }
                result.pinnedRepositories = Self.knotlessRepositories(records, owner: object["handle"] as? String ?? reference.owner)
            }
            return result
        }
        guard let repo = reference.repository, let key = reference.key else { return nil }
        let heading = "@\(reference.owner)/\(repo)"
        if case .commit = reference.kind {
            let repoURI = "at://\(ownerDID)/dev.knotless.repo/\(repo)"
            guard let object = await request(method: "dev.knotless.getCommit", query: ["repo": repoURI, "sha": key]),
                  let commit = object["commit"] as? [String: Any],
                  let message = commit["message"] as? String, !message.isEmpty else { return nil }
            let lines = message.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false)
            var metadata = ForgeDetailMetadata(provider: "Knotless", kind: .commit, heading: heading,
                title: String(lines[0]), description: lines.count > 1 ? String(lines[1]) : nil,
                status: String(key.prefix(8)))
            metadata.author = (commit["author"] as? [String: Any])?["name"] as? String
            if let files = object["files"] as? [[String: Any]] {
                metadata.changedFiles = files.count
                func count(_ value: Any?) -> Int {
                    guard let value = value as? Int, (0...1_000_000).contains(value) else { return 0 }
                    return value
                }
                metadata.additions = files.reduce(0) { $0 + count($1["added"]) }
                metadata.deletions = files.reduce(0) { $0 + count($1["removed"]) }
                if let first = files.first {
                    metadata.diffFile = first["new"] as? String ?? first["old"] as? String
                    metadata.diffLines = ((first["rows"] as? [[String: Any]]) ?? []).compactMap { row in
                        guard let kind = row["kind"] as? String, kind != "h", let text = row["text"] as? String else { return nil }
                        return ForgeDetailMetadata.DiffLine(kind: kind, text: String(text.prefix(300)))
                    }.prefix(8).map { $0 }
                }
            }
            return metadata
        }
        guard let author = reference.author,
              let authorDID = try? await ATProtoPublicRepository.resolveDID(for: author) else { return nil }
        let collection = reference.kind == .pull ? "dev.knotless.pull" : "dev.knotless.issue"
        guard let data = try? await ATProtoPublicRepository.record(uri: "at://\(authorDID)/\(collection)/\(key)"),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let value = object["value"] as? [String: Any],
              let title = value["title"] as? String, !title.isEmpty else { return nil }
        var metadata = ForgeDetailMetadata(provider: "Knotless", kind: reference.kind, heading: heading,
                                           title: title, description: value["body"] as? String, status: nil)
        let authorProfile = await request(origin: "https://public.api.bsky.app", method: "app.bsky.actor.getProfile", query: ["actor": authorDID])
        metadata.author = authorProfile?["handle"] as? String ?? author
        metadata.sourceBranch = (value["head"] as? [String: Any])?["branch"] as? String
        metadata.targetBranch = value["base"] as? String
        metadata.createdAt = Self.date(value["createdAt"] as? String)
        return metadata
    }

    private static func loadTangled(_ reference: Reference, ownerDID: String) async -> ForgeDetailMetadata? {
        if case .profile = reference.kind {
            let profile = await request(origin: "https://public.api.bsky.app", method: "app.bsky.actor.getProfile", query: ["actor": ownerDID]) ?? [:]
            let handle = profile["handle"] as? String ?? reference.owner
            let tangled = await request(origin: "https://api.tangled.org", method: "org.tangled.actor.getProfile", query: ["actor": "at://\(ownerDID)/org.tangled.actor.profile/self"])
            let value = tangled?["value"] as? [String: Any]
            var result = ForgeDetailMetadata(provider: "Tangled", kind: .profile, heading: "@\(handle)",
                title: profile["displayName"] as? String ?? handle,
                description: value?["description"] as? String ?? profile["description"] as? String, status: nil)
            result.avatarURL = Self.httpsURL(profile["avatar"] as? String)
            result.websiteURL = (value?["links"] as? [String])?.compactMap { Self.httpsURL($0) }.first
            result.location = value?["location"] as? String
            result.pronouns = value?["pronouns"] as? String
            let repos = await request(origin: "https://api.tangled.org", method: "org.tangled.repo.listRepos", query: ["subject": ownerDID, "limit": "50"])
            if let items = repos?["items"] as? [[String: Any]] {
                if repos?["cursor"] == nil { result.repositoryCount = items.count }
                result.pinnedRepositories = Self.tangledRepositories(items, pinned: value?["pinnedRepositories"] as? [String] ?? [], owner: handle)
            }
            if let strings = await request(origin: "https://api.tangled.org", method: "org.tangled.string.listStrings", query: ["subject": ownerDID, "limit": "20"]) {
                result.stringCount = Self.commentCount(strings["total"])
            }
            return result
        }
        guard let repo = reference.repository else { return nil }
        var components = URLComponents()
        components.scheme = "https"
        components.host = "tangled.org"
        components.path = "/\(reference.owner)/\(repo)"
        guard let repoURL = components.url else { return nil }
        let metadata: TangledRepositoryMetadata?
        switch reference.kind {
        case .pull, .pipeline:
            metadata = await TangledRepositoryCache.shared.metadata(for: repoURL)
        default:
            metadata = await TangledRepositoryCache.shared.basicMetadata(for: repoURL)
        }
        guard let metadata else { return nil }
        let heading = "@\(reference.owner)/\(repo)"
        switch reference.kind {
        case .commit:
            guard let key = reference.key else { return nil }
            var result = ForgeDetailMetadata(provider: "Tangled", kind: .commit, heading: heading,
                title: String(localized: "Commit"), description: nil, status: String(key.prefix(8)))
            result.targetBranch = metadata.branch
            return result
        case .pipeline:
            var result = ForgeDetailMetadata(provider: "Tangled", kind: .pipeline, heading: heading,
                title: String(localized: "Spindle CI Pipelines"), description: metadata.description, status: reference.key)
            result.targetBranch = metadata.branch
            result.spindle = metadata.spindle
            return result
        case .issue, .pull:
            guard let key = reference.key, let did = metadata.repositoryDID,
                  let object = await request(origin: "https://api.tangled.org", method: "org.tangled.track.getTicket",
                                             query: ["uri": "at://\(did)/org.tangled.track.ticket/\(key)"]),
                  let value = object["value"] as? [String: Any] else { return nil }
            func text(_ item: Any?) -> String? {
                if let string = item as? String { return string }
                return (item as? [String: Any])?["text"] as? String
            }
            guard let title = text(value["title"]), !title.isEmpty else { return nil }
            var result = ForgeDetailMetadata(provider: "Tangled", kind: reference.kind, heading: heading,
                title: title, description: text(value["body"]), status: object["state"] as? String ?? value["state"] as? String)
            result.ticketNumber = key
            result.commentCount = Self.commentCount(object["commentCount"])
            result.labels = Self.ticketLabels(value["labels"])
            result.targetBranch = value["targetBranch"] as? String
            result.createdAt = Self.date(value["createdAt"] as? String)
            if reference.kind == .pull, let knot = metadata.knot {
                let patch = await TangledRepositoryCache.patchDetails(knot: knot, repositoryDID: did, ticket: key)
                result.sourceBranch = patch.branch
                result.roundCount = patch.count
            }
            if let authorDID = object["author"] as? String ?? value["x-tngl-editor"] as? String,
               let profile = await request(origin: "https://public.api.bsky.app", method: "app.bsky.actor.getProfile", query: ["actor": authorDID]) {
                result.author = profile["handle"] as? String
            }
            return result
        case .profile:
            return nil
        }
    }

    nonisolated static func date(_ value: String?) -> Date? {
        guard let value else { return nil }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.date(from: value) ?? ISO8601DateFormatter().date(from: value)
    }

    nonisolated static func httpsURL(_ raw: String?) -> URL? {
        guard let raw, let url = URL(string: raw), url.scheme?.lowercased() == "https",
              url.host != nil, url.user == nil, url.password == nil else { return nil }
        return url
    }

    nonisolated static func repositoryURL(provider: String, owner: String, name: String) -> URL? {
        guard name.range(of: #"^[a-zA-Z0-9._-]{1,128}$"#, options: .regularExpression) != nil else { return nil }
        var components = URLComponents()
        components.scheme = "https"
        components.host = provider == "Tangled" ? "tangled.org" : "knotless.dev"
        components.path = "/\(owner)/\(name)"
        return components.url
    }

    nonisolated static func knotlessRepositories(_ records: [[String: Any]], owner: String) -> [ForgeDetailMetadata.PinnedRepository] {
        records.compactMap { record in
            guard let value = record["value"] as? [String: Any], let name = value["name"] as? String,
                  let url = repositoryURL(provider: "Knotless", owner: owner, name: name) else { return nil }
            return ForgeDetailMetadata.PinnedRepository(name: name, description: value["description"] as? String, url: url)
        }.prefix(2).map { $0 }
    }

    nonisolated static func tangledRepositories(_ records: [[String: Any]], pinned: [String], owner: String) -> [ForgeDetailMetadata.PinnedRepository] {
        let sorted = records.sorted { left, right in
            func rank(_ item: [String: Any]) -> Int {
                guard let uri = item["uri"] as? String, uri.hasPrefix("at://"),
                      let did = uri.dropFirst(5).split(separator: "/").first else { return Int.max }
                return pinned.firstIndex(of: String(did)) ?? Int.max
            }
            return rank(left) < rank(right)
        }
        return sorted.compactMap { item in
            guard let value = item["value"] as? [String: Any],
                  let declaration = value["declaration"] as? [String: Any], let name = declaration["name"] as? String,
                  let url = repositoryURL(provider: "Tangled", owner: owner, name: name) else { return nil }
            return ForgeDetailMetadata.PinnedRepository(name: name, description: value["description"] as? String, url: url)
        }.prefix(2).map { $0 }
    }

    nonisolated static func ticketLabels(_ value: Any?) -> [String] {
        var seen: Set<String> = []
        return ((value as? [String]) ?? []).compactMap { label in
            let trimmed = String(label.trimmingCharacters(in: .whitespacesAndNewlines).prefix(100))
            guard !trimmed.isEmpty, seen.insert(trimmed).inserted else { return nil }
            return trimmed
        }.prefix(6).map { $0 }
    }

    nonisolated static func commentCount(_ value: Any?) -> Int? {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
              number.doubleValue.isFinite, number.doubleValue >= 0,
              number.doubleValue <= Double(Int32.max), number.doubleValue.rounded() == number.doubleValue else { return nil }
        return number.intValue
    }

    private static func request(origin: String = "https://knotless.dev", method: String, query: [String: String]) async -> [String: Any]? {
        guard var components = URLComponents(string: "\(origin)/xrpc/\(method)") else { return nil }
        components.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) }
        guard let url = components.url else { return nil }
        var request = URLRequest(url: url)
        request.timeoutInterval = 8
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { return nil }
        return try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    }
}
