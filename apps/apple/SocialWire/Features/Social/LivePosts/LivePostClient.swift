import Foundation
import ReadStateCore

/// Live posts written directly to the viewer's PDS, mirroring web `livePostClient.ts`.
///
/// Each update is one atomic `applyWrites` commit — the appended standard.site document (and
/// its Offprint wrapper), the next thread post, and the updated event — guarded by
/// `swapCommit`. Strong references are computed locally so the event can point at records
/// created in the same commit, and a lost response is resolved by exact-CID readback rather
/// than a blind retry.
@MainActor
struct LivePostClient {
    static let collection = "app.thesocialwire.liveEvent"
    static let post = "app.bsky.feed.post"
    static let document = "site.standard.document"
    static let publication = "site.standard.publication"
    static let offprintArticle = "app.offprint.document.article"

    let xrpc: XRPCClient
    let did: String
    let resolveHandle: PostFacetEncoder.HandleResolver
    /// The viewer's PDS origin, used to build article image URLs.
    let pdsURL: () -> URL?

    private struct RecordList: Decodable {
        struct Item: Decodable { let uri: String; let cid: String; let value: [String: JSONValue] }
        let records: [Item]
        let cursor: String?
    }
    private struct Commit: Decodable { let cid: String }
    private struct Record: Decodable { let uri: String; let cid: String?; let value: [String: JSONValue] }
    private struct UploadedBlob: Decodable { let blob: JSONValue }

    // MARK: Reading

    func events() async throws -> [LiveEvent] {
        try await list(Self.collection).map { LiveEvent(uri: $0.uri, cid: $0.cid, value: $0.value) }
            .sorted { ($0.updatedAt ?? .distantPast) > ($1.updatedAt ?? .distantPast) }
    }

    func publications() async throws -> [LiveArticlePublication] {
        try await list(Self.publication).compactMap { LiveArticlePublication(uri: $0.uri, record: $0.value) }
            .sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    // MARK: Writing

    func start(title rawTitle: String, tags rawTags: [String], destination: LivePostDestination,
               publication: LiveArticlePublication?) async throws -> LiveEvent {
        let title = rawTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty, title.utf8.count <= 500 else { throw LivePostError.invalidTitle }
        var seen = Set<String>()
        let tags = rawTags.map { $0.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "#", with: "") }
            .filter { !$0.isEmpty && seen.insert($0).inserted }
        guard tags.count <= 20, tags.allSatisfy({ $0.utf8.count <= 128 && !$0.contains(where: \.isNewline) }) else {
            throw LivePostError.invalidTitle
        }
        if destination.postsToBlog {
            guard let publication, try await publications().contains(where: { $0.uri == publication.uri }) else {
                throw LivePostError.publicationUnavailable
            }
            guard publication.isEditable else { throw LivePostError.publicationNotEditable }
        }
        let now = SkejScheduleTime.string(.now)
        let rkey = DeterministicKeys.generateTID()
        var value: [String: JSONValue] = [
            "$type": .string(Self.collection), "title": .string(title),
            "tags": .array(tags.map(JSONValue.string)), "destination": .string(destination.rawValue),
            "timestampFormat": .string(LiveTimestamp.Format.time24.rawValue), "timeZone": .string(TimeZone.current.identifier),
            "createdAt": .string(now), "updatedAt": .string(now), "entries": .array([]),
        ]
        if destination.postsToBlog, let publication { value["publicationUri"] = .string(publication.uri) }
        let event = LiveEvent(uri: "at://\(did)/\(Self.collection)/\(rkey)", cid: "", value: value)
        return try await commit(event, writes: [write("create", Self.collection, rkey, value)], swapCommit: nil)
    }

    func publish(_ text: String, media draft: LiveUpdateMedia = LiveUpdateMedia(), to event: LiveEvent) async throws -> LiveEvent {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (!trimmed.isEmpty || !draft.isEmpty), text.utf8.count <= 30_000 else { throw LivePostError.invalidUpdate }
        try draft.validate()
        let rkey = try recordKey(event.uri, collection: Self.collection)
        let swap = try await latestCommit()
        let current = try await fetch(event.uri)
        guard !current.isEnded else { throw LivePostError.ended }
        guard current.cid == event.cid else { throw LivePostError.changedElsewhere }
        guard current.entryCount < 500 else { throw LivePostError.updateLimit }
        let destination = LivePostDestination(rawValue: current.destination) ?? .bluesky

        let postText = Self.postText("\(current.title)\n\n\(trimmed)", tags: current.tags)
        if destination.postsToBluesky, postText.count > 300 || postText.utf8.count > 3000 { throw LivePostError.tooLong }

        var publication: LiveArticlePublication?
        if destination.postsToBlog {
            guard case .string(let uri) = current.value["publicationUri"],
                  let found = try await publications().first(where: { $0.uri == uri }) else { throw LivePostError.publicationUnavailable }
            guard found.isEditable else { throw LivePostError.publicationNotEditable }
            publication = found
        }

        let createdDate = Date.now
        let createdAt = SkejScheduleTime.string(createdDate)
        let operationID = UUID().uuidString.lowercased()
        let media = draft.isEmpty ? nil : try await upload(draft)
        var entry: [String: JSONValue] = ["id": .string(operationID), "createdAt": .string(createdAt), "text": .string(trimmed)]
        if let media, let fingerprint = draft.fingerprint {
            entry["attachmentsFingerprint"] = .string(fingerprint)
            entry["media"] = media.entryValue
        }
        var next = current.value
        next["updatedAt"] = .string(createdAt)
        let (format, zone) = LiveTimestamp.settings(for: current.value)
        next["timestampFormat"] = .string(format.rawValue)
        next["timeZone"] = .string(zone.identifier)
        var writes: [JSONValue] = []

        if let publication {
            let heading = LiveTimestamp.heading(for: createdDate, format: format, timeZone: zone)
            let articleRef = current.reference("articleRef")
            let docKey = try articleRef.flatMap { ref -> String? in
                guard case .string(let uri) = ref["uri"] else { return nil }
                return try recordKey(uri, collection: Self.document)
            } ?? rkey
            var previous: [String: JSONValue] = [:]
            if let articleRef {
                let existing = try await getRecord(Self.document, rkey: docKey)
                guard .string(existing.cid ?? "") == articleRef["cid"] else { throw LivePostError.articleChangedElsewhere }
                previous = existing.value
                guard previous["site"] == current.value["publicationUri"] else { throw LivePostError.articleChangedElsewhere }
            }
            let path: String = {
                if case .string(let existing) = previous["path"] { return existing }
                return publication.host == .offprint ? "/a/\(docKey)-live" : "/live-\(docKey)"
            }()
            var record = previous
            record["$type"] = .string(Self.document)
            record["site"] = .string(publication.uri)
            record["title"] = .string(current.title)
            record["path"] = .string(path)
            record["publishedAt"] = previous["publishedAt"] ?? .string(createdAt)
            record["updatedAt"] = .string(createdAt)
            record["tags"] = .array(current.tags.map(JSONValue.string))
            var previousContent: [String: JSONValue]?
            if case .object(let content) = previous["content"] { previousContent = content }
            record["content"] = .object(try LiveArticleContent.append(
                host: publication.host, previous: previousContent, heading: heading, text: trimmed, media: media, authorDID: did))
            var textParts: [String] = []
            if case .string(let old) = previous["textContent"], !old.isEmpty { textParts.append(old) }
            textParts.append(heading)
            if !trimmed.isEmpty { textParts.append(trimmed) }
            record["textContent"] = .string(textParts.joined(separator: "\n\n"))
            guard (try JSONEncoder().encode(record)).count <= 900_000 else { throw LivePostError.articleNotAppendable }

            let ref: [String: JSONValue] = ["uri": .string("at://\(did)/\(Self.document)/\(docKey)"), "cid": .string(try Self.cid(record))]
            entry["articleRef"] = .object(ref)
            next["articleRef"] = .object(ref)
            next["articleUrl"] = .string(publication.url + path)
            writes.append(write(articleRef == nil ? "create" : "update", Self.document, docKey, record))

            if publication.host == .offprint {
                var wrapper: [String: JSONValue] = [:]
                if let articleRef {
                    wrapper = try await getRecord(Self.offprintArticle, rkey: docKey).value
                    guard case .object(let linked) = wrapper["document"], linked["uri"] == articleRef["uri"], linked["cid"] == articleRef["cid"] else {
                        throw LivePostError.articleChangedElsewhere
                    }
                }
                wrapper["$type"] = .string(Self.offprintArticle)
                wrapper["document"] = .object(["$type": .string("com.atproto.repo.strongRef")].merging(ref) { $1 })
                writes.append(write(articleRef == nil ? "create" : "update", Self.offprintArticle, docKey, wrapper))
            }
        }

        if destination.postsToBluesky {
            var post: [String: JSONValue] = ["$type": .string(Self.post), "text": .string(postText), "createdAt": .string(createdAt)]
            let facets = await PostFacetEncoder.facets(for: postText, resolve: resolveHandle)
            if !facets.isEmpty { post["facets"] = .array(facets) }
            if let embed = media?.postEmbed { post["embed"] = embed }
            let root = current.reference("threadRoot"), last = current.reference("threadLast")
            if let root, let last { post["reply"] = .object(["root": .object(root), "parent": .object(last)]) }
            let updateKey = LiveRecordKey.make(operationID: operationID, createdAt: createdDate)
            let postRef: [String: JSONValue] = ["uri": .string("at://\(did)/\(Self.post)/\(updateKey)"), "cid": .string(try Self.cid(post))]
            entry["postRef"] = .object(postRef)
            next["threadRoot"] = root.map(JSONValue.object) ?? .object(postRef)
            next["threadLast"] = .object(postRef)
            writes.append(write("create", Self.post, updateKey, post))
        }

        var entries: [JSONValue] = []
        if case .array(let existing) = current.value["entries"] { entries = existing }
        next["entries"] = .array(entries + [.object(entry)])
        writes.append(write("update", Self.collection, rkey, next))
        return try await commit(LiveEvent(uri: current.uri, cid: current.cid, value: next), writes: writes, swapCommit: swap)
    }

    func end(_ event: LiveEvent) async throws -> LiveEvent {
        let rkey = try recordKey(event.uri, collection: Self.collection)
        let swap = try await latestCommit()
        let current = try await fetch(event.uri)
        if current.isEnded { return current }
        guard current.cid == event.cid else { throw LivePostError.changedElsewhere }
        let now = SkejScheduleTime.string(.now)
        var next = current.value
        next["endedAt"] = .string(now)
        next["updatedAt"] = .string(now)
        return try await commit(LiveEvent(uri: current.uri, cid: current.cid, value: next),
                                writes: [write("update", Self.collection, rkey, next)], swapCommit: swap)
    }

    /// Web `livePostText`: the update, then the event's tags as hashtags.
    static func postText(_ text: String, tags: [String]) -> String {
        let hashtags = tags.map { "#" + $0.replacingOccurrences(of: "#", with: "").filter { !$0.isWhitespace } }.joined(separator: " ")
        return [text.trimmingCharacters(in: .whitespacesAndNewlines), hashtags].filter { !$0.isEmpty }.joined(separator: "\n\n")
    }

    static func cid(_ value: [String: JSONValue]) throws -> String {
        try ReadStateRecordCID.cid(json: JSONEncoder().encode(value))
    }

    // MARK: Private

    private func upload(_ draft: LiveUpdateMedia) async throws -> PreparedLiveMedia {
        var prepared = PreparedLiveMedia()
        if let gif = draft.gif { prepared.gif = (gif.url.absoluteString, gif.alt) }
        guard !draft.images.isEmpty else { return prepared }
        guard let pds = pdsURL(), pds.scheme == "https" else { throw LivePostError.invalidMedia("The Article Media Requires Your PDS Endpoint.") }
        prepared.pdsURL = pds.absoluteString.hasSuffix("/") ? String(pds.absoluteString.dropLast()) : pds.absoluteString
        for image in draft.images {
            let data = try await xrpc.socialUploadBlobData(data: image.data, mimeType: image.mimeType, expectedViewer: did)
            let blob = try JSONDecoder().decode(UploadedBlob.self, from: data).blob
            prepared.images.append((blob, image.alt, (max(1, image.width), max(1, image.height))))
        }
        return prepared
    }

    private func list(_ collection: String) async throws -> [RecordList.Item] {
        var items: [RecordList.Item] = []
        var cursor: String?
        var seen = Set<String>()
        repeat {
            var query = ["repo": did, "collection": collection, "limit": "100"]
            if let cursor { query["cursor"] = cursor }
            let data = try await xrpc.socialPDSGetData(method: "com.atproto.repo.listRecords", query: query, expectedViewer: did)
            let page = try JSONDecoder().decode(RecordList.self, from: data)
            items += page.records.filter { $0.uri.hasPrefix("at://\(did)/\(collection)/") && $0.value["$type"] == .string(collection) }
            cursor = page.cursor
            if let cursor, !seen.insert(cursor).inserted { break }
        } while cursor != nil && items.count < 1000
        return items
    }

    private func commit(_ event: LiveEvent, writes: [JSONValue], swapCommit: String?) async throws -> LiveEvent {
        guard (try JSONEncoder().encode(event.value)).count <= 900_000 else { throw LivePostError.updateLimit }
        let expected = try Self.cid(event.value)
        var body: [String: JSONValue] = ["repo": .string(did), "writes": .array(writes)]
        if let swapCommit { body["swapCommit"] = .string(swapCommit) }
        do {
            _ = try await xrpc.socialPDSPostData(method: "com.atproto.repo.applyWrites",
                                                 body: try JSONEncoder().encode(body), expectedViewer: did)
        } catch {
            // Exact CID readback resolves a dropped response; never blindly repeat a write.
            if let actual = try? await fetch(event.uri), actual.cid == expected { return actual }
            throw error
        }
        return LiveEvent(uri: event.uri, cid: expected, value: event.value)
    }

    private func getRecord(_ collection: String, rkey: String) async throws -> Record {
        let data = try await xrpc.socialPDSGetData(method: "com.atproto.repo.getRecord",
            query: ["repo": did, "collection": collection, "rkey": rkey], expectedViewer: did)
        let record = try JSONDecoder().decode(Record.self, from: data)
        guard record.uri == "at://\(did)/\(collection)/\(rkey)", record.value["$type"] == .string(collection) else {
            throw LivePostError.invalidRecord
        }
        return record
    }

    private func fetch(_ uri: String) async throws -> LiveEvent {
        let record = try await getRecord(Self.collection, rkey: try recordKey(uri, collection: Self.collection))
        guard let cid = record.cid else { throw LivePostError.invalidRecord }
        return LiveEvent(uri: uri, cid: cid, value: record.value)
    }

    private func latestCommit() async throws -> String {
        let data = try await xrpc.socialPDSGetData(method: "com.atproto.sync.getLatestCommit", query: ["did": did], expectedViewer: did)
        return try JSONDecoder().decode(Commit.self, from: data).cid
    }

    private func recordKey(_ uri: String, collection: String) throws -> String {
        let prefix = "at://\(did)/\(collection)/"
        let key = String(uri.dropFirst(prefix.count))
        guard uri.hasPrefix(prefix), key.range(of: #"^[a-zA-Z0-9._~:-]+$"#, options: .regularExpression) != nil else {
            throw LivePostError.invalidRecord
        }
        return key
    }

    private func write(_ action: String, _ collection: String, _ rkey: String, _ value: [String: JSONValue]) -> JSONValue {
        .object([
            "$type": .string("com.atproto.repo.applyWrites#\(action)"),
            "collection": .string(collection), "rkey": .string(rkey), "value": .object(value),
        ])
    }
}
