import Foundation
import Feeds
import Observation

@MainActor
@Observable
final class NotificationsModel {
    enum Filter: String, CaseIterable, Identifiable {
        case all = "All"
        case mentions = "Mentions"

        var id: Self { self }
    }

    struct NotificationItem: Decodable, Identifiable, Sendable, Equatable {
        struct Author: Decodable, Sendable, Equatable {
            let did: String
            let handle: String
            let displayName: String?
            let pronouns: String?
            let avatar: URL?
        }

        struct Record: Decodable, Sendable, Equatable {
            struct Subject: Decodable, Sendable, Equatable {
                let uri: String?
            }

            let text: String?
            let subject: Subject?
            let createdAt: Date?

            init(text: String?, subject: Subject? = nil, createdAt: Date? = nil) {
                self.text = text
                self.subject = subject
                self.createdAt = createdAt
            }

            init(from decoder: any Decoder) throws {
                let container = try decoder.container(keyedBy: CodingKeys.self)
                text = try? container.decodeIfPresent(String.self, forKey: .text)
                // Follow and block records use a DID string subject; only strong references carry a URI.
                subject = try? container.decodeIfPresent(Subject.self, forKey: .subject)
                createdAt = try? container.decodeIfPresent(Date.self, forKey: .createdAt)
            }

            private enum CodingKeys: String, CodingKey {
                case text, subject, createdAt
            }
        }

        let uri: String
        let cid: String?
        let author: Author
        let reason: String
        let reasonSubject: String?
        let record: Record
        var isRead: Bool
        let indexedAt: Date

        init(
            uri: String,
            cid: String? = nil,
            author: Author,
            reason: String,
            reasonSubject: String?,
            record: Record,
            isRead: Bool,
            indexedAt: Date
        ) {
            self.uri = uri
            self.cid = cid
            self.author = author
            self.reason = reason
            self.reasonSubject = reasonSubject
            self.record = record
            self.isRead = isRead
            self.indexedAt = indexedAt
        }

        var id: String { "\(reason):\(uri)" }
    }

    struct NotificationGroup: Identifiable, Equatable {
        let key: String
        var notifications: [NotificationItem]

        var id: String { key }
        var latest: NotificationItem { notifications[0] }
        var isRead: Bool { notifications.allSatisfy(\.isRead) }
        var authors: [NotificationItem.Author] {
            var seen: Set<String> = []
            return notifications.map(\.author).filter { seen.insert($0.did).inserted }
        }
    }

    struct PostPreview: Sendable {
        let uri: String
        let cid: String?
        let author: NotificationItem.Author
        let text: String
        let createdAt: Date?
        let images: [TimelineImage]
        let externalEmbed: TimelineExternalEmbed?
    }

    var filter: Filter = .all
    private(set) var notifications: [NotificationItem] = []
    private(set) var isLoading = false
    private(set) var isLoadingMore = false
    private(set) var didFail = false
    private(set) var readErrorMessage: String?
    private(set) var postPreviews: [String: PostPreview] = [:]
    /// Increments only when a mark-read request succeeds, so background refreshes don't trigger haptics.
    private(set) var markReadSuccessCount = 0

    private var cursor: String?
    private var loadingPostURIs: Set<String> = []

    var visibleNotifications: [NotificationItem] {
        switch filter {
        case .all:
            notifications
        case .mentions:
            notifications.filter { $0.reason == "mention" }
        }
    }

    /// Matches Bluesky: only events within 48 hours combine, so older activity keeps its own row.
    var visibleGroups: [NotificationGroup] {
        var groups: [NotificationGroup] = []
        var openGroupIndex: [String: Int] = [:]
        var windowCount: [String: Int] = [:]
        for notification in visibleNotifications {
            let base = groupKey(for: notification)
            if let index = openGroupIndex[base],
               abs(groups[index].latest.indexedAt.timeIntervalSince(notification.indexedAt)) < Self.groupWindow {
                groups[index].notifications.append(notification)
                continue
            }
            let count = windowCount[base, default: 0]
            windowCount[base] = count + 1
            openGroupIndex[base] = groups.count
            groups.append(NotificationGroup(key: count == 0 ? base : "\(base)#\(count)", notifications: [notification]))
        }
        return groups
    }

    private static let groupWindow: TimeInterval = 48 * 60 * 60

    func load(using request: @escaping AppServices.AppViewRequest) async {
        guard notifications.isEmpty, !isLoading else { return }
        await fetch(replacing: true, using: request)
    }

    func refresh(using request: @escaping AppServices.AppViewRequest) async {
        await fetch(replacing: true, using: request)
    }

    /// Prepends the newest page without a spinner, keeping older rows already loaded.
    /// Failures keep the current rows; explicit refresh surfaces errors.
    @discardableResult
    func refreshLatest(using request: @escaping AppServices.AppViewRequest) async -> Bool {
        guard !isLoading else { return false }
        guard !notifications.isEmpty else { return await fetch(replacing: true, using: request) }
        do {
            let data = try await request("app.bsky.notification.listNotifications", ["limit": "50"])
            let response = try Self.decoder.decode(Response.self, from: data)
            // Read current rows after the await: pagination may have appended meanwhile.
            (notifications, cursor) = Self.mergeLatest(
                existing: notifications,
                existingCursor: cursor,
                fresh: response.notifications,
                freshCursor: response.cursor
            )
            return true
        } catch {
            return false
        }
    }

    /// Loads previews for the newest groups so their rows paint complete when opened.
    func prefetchPostPreviews(
        limit: Int = 8,
        using request: @escaping AppServices.AppViewRequest
    ) async {
        let targets = visibleGroups.prefix(limit).map(\.latest)
        await withTaskGroup(of: Void.self) { group in
            for notification in targets {
                group.addTask { await self.loadPostPreview(for: notification, using: request) }
            }
        }
    }

    /// Fresh rows replace overlapping ones (read state may have changed elsewhere). Older loaded
    /// rows stay, with their cursor, only when the fresh page overlaps them; otherwise there may
    /// be a gap, so the fresh page starts over.
    static func mergeLatest(
        existing: [NotificationItem],
        existingCursor: String?,
        fresh: [NotificationItem],
        freshCursor: String?
    ) -> (notifications: [NotificationItem], cursor: String?) {
        let freshIDs = Set(fresh.map(\.id))
        guard let oldest = fresh.map(\.indexedAt).min(),
              existing.contains(where: { freshIDs.contains($0.id) })
        else { return (fresh, freshCursor) }
        let tail = existing.filter { !freshIDs.contains($0.id) && $0.indexedAt < oldest }
        return (fresh + tail, tail.isEmpty ? freshCursor : existingCursor)
    }

    @discardableResult
    func refreshAndMarkPreviouslyLoadedRead(
        using request: @escaping AppServices.AppViewRequest,
        procedure: @escaping AppServices.AppViewProcedure
    ) async -> Bool {
        let previousUnreadDate = notifications
            .filter { !$0.isRead }
            .map(\.indexedAt)
            .max()
        guard await fetch(replacing: true, using: request) else { return false }
        guard let previousUnreadDate else { return true }
        return await markRead(through: previousUnreadDate, using: procedure)
    }

    func loadMore(
        after group: NotificationGroup,
        using request: @escaping AppServices.AppViewRequest
    ) async {
        guard group.id == visibleGroups.last?.id,
              cursor != nil,
              !isLoadingMore else { return }
        await fetch(replacing: false, using: request)
    }

    @discardableResult
    func markRead(
        through date: Date,
        using procedure: @escaping AppServices.AppViewProcedure
    ) async -> Bool {
        let previous = notifications
        for index in notifications.indices where notifications[index].indexedAt <= date {
            notifications[index].isRead = true
        }
        readErrorMessage = nil

        do {
            let body = try JSONEncoder.notificationEncoder.encode(UpdateSeenRequest(seenAt: date))
            _ = try await procedure("app.bsky.notification.updateSeen", body)
            markReadSuccessCount += 1
            return true
        } catch {
            notifications = previous
            readErrorMessage = "The Social Wire couldn’t mark notifications as read."
            return false
        }
    }

    @discardableResult
    func markAllRead(
        at seenAt: Date = .now,
        using procedure: @escaping AppServices.AppViewProcedure
    ) async -> Bool {
        guard !notifications.isEmpty else { return true }
        return await markRead(through: seenAt, using: procedure)
    }

    func dismissReadError() {
        readErrorMessage = nil
    }

    func loadPostPreview(
        for notification: NotificationItem,
        using request: @escaping AppServices.AppViewRequest
    ) async {
        guard let uri = postURI(for: notification),
              postPreviews[uri] == nil,
              loadingPostURIs.insert(uri).inserted else { return }
        defer { loadingPostURIs.remove(uri) }

        guard let data = try? await request("app.bsky.feed.getPosts", ["uris": uri]),
              let response = try? Self.decoder.decode(PostsResponse.self, from: data),
              let post = response.posts.first else { return }
        postPreviews[uri] = PostPreview(
            uri: post.uri,
            cid: post.cid,
            author: post.author,
            text: post.record.text ?? "",
            createdAt: post.record.createdAt,
            images: post.embed?.timelineImages ?? [],
            externalEmbed: post.embed?.timelineExternalEmbed
        )
    }

    func actionPost(for notification: NotificationItem) -> TimelinePost? {
        if let uri = postURI(for: notification),
           let preview = postPreviews[uri],
           let cid = preview.cid, !cid.isEmpty {
            return TimelinePost(
                uri: preview.uri,
                cid: cid,
                author: TimelineAuthor(
                    did: preview.author.did,
                    handle: preview.author.handle,
                    displayName: preview.author.displayName,
                    avatarURL: preview.author.avatar
                ),
                text: preview.text,
                createdAt: preview.createdAt ?? notification.indexedAt
            )
        }
        let directPostReasons = ["reply", "quote", "mention", "subscribed-post"]
        guard directPostReasons.contains(notification.reason),
              notification.uri.contains("/app.bsky.feed.post/"),
              let cid = notification.cid ?? postPreviews[notification.uri]?.cid,
              !cid.isEmpty else {
            return nil
        }
        let preview = postPreviews[notification.uri]
        return TimelinePost(
            uri: notification.uri,
            cid: cid,
            author: TimelineAuthor(
                did: notification.author.did,
                handle: notification.author.handle,
                displayName: notification.author.displayName,
                avatarURL: notification.author.avatar
            ),
            text: notification.record.text ?? preview?.text ?? "",
            createdAt: notification.record.createdAt ?? preview?.createdAt ?? notification.indexedAt
        )
    }

    func postURI(for notification: NotificationItem) -> String? {
        switch notification.reason {
        case "like", "like-via-repost", "repost", "repost-via-repost":
            // Via-repost events name the viewer's repost record as reasonSubject;
            // the like/repost record's strong reference still names the original post.
            [notification.reasonSubject, notification.record.subject?.uri]
                .compactMap { $0 }
                .first { $0.contains("/app.bsky.feed.post/") }
        case "mention", "subscribed-post":
            notification.uri
        default:
            nil
        }
    }

    @discardableResult
    private func fetch(
        replacing: Bool,
        using request: @escaping AppServices.AppViewRequest
    ) async -> Bool {
        if replacing {
            isLoading = true
        } else {
            isLoadingMore = true
        }
        didFail = false
        defer {
            isLoading = false
            isLoadingMore = false
        }

        do {
            var parameters = ["limit": "50"]
            if !replacing, let cursor {
                parameters["cursor"] = cursor
            }
            let data = try await request("app.bsky.notification.listNotifications", parameters)
            let response = try Self.decoder.decode(Response.self, from: data)
            notifications = replacing ? response.notifications : notifications + response.notifications
            cursor = response.cursor
            return true
        } catch {
            didFail = true
            return false
        }
    }

    private func groupKey(for notification: NotificationItem) -> String {
        switch notification.reason {
        case "like", "repost", "like-via-repost", "repost-via-repost":
            // Without a usable target, combining actions could hide unrelated posts.
            if let subject = postURI(for: notification) {
                return "\(notification.reason)|\(subject)"
            }
            return notification.id
        case "follow":
            return "follow|follow"
        case "starterpack-joined":
            if let subject = notification.reasonSubject {
                return "\(notification.reason)|\(subject)"
            }
            return notification.id
        default:
            // Replies, mentions, quotes, posts, verification changes and unknown
            // reasons each carry their own content and must remain visible.
            return notification.id
        }
    }

    private static var decoder: JSONDecoder {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { decoder in
            let value = try decoder.singleValueContainer().decode(String.self)
            if let date = try? Date(value, strategy: .iso8601) {
                return date
            }
            let strategy = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
            return try strategy.parse(value)
        }
        return decoder
    }
}

private extension NotificationsModel {
    struct Response: Decodable {
        let cursor: String?
        let notifications: [NotificationItem]
    }

    struct PostsResponse: Decodable {
        struct Post: Decodable {
            let uri: String
            let cid: String?
            let author: NotificationItem.Author
            let record: NotificationItem.Record
            let embed: Embed?
        }

        let posts: [Post]
    }

    struct Embed: Decodable {
        let images: [Image]?
        let items: [GalleryImage]?
        let media: Media?
        let external: External?

        var timelineImages: [TimelineImage] {
            if let images = images ?? media?.images { return images.map(\.timelineImage) }
            if let items = items ?? media?.items { return items.map(\.timelineImage) }
            return []
        }

        var timelineExternalEmbed: TimelineExternalEmbed? {
            guard let external = external ?? media?.external,
                  let uri = external.uri,
                  let title = external.title else { return nil }
            return TimelineExternalEmbed(
                uri: uri,
                title: title,
                description: external.description ?? "",
                thumbnailURL: external.thumb
            )
        }
    }

    struct Media: Decodable {
        let images: [Image]?
        let items: [GalleryImage]?
        let external: External?
    }

    struct Image: Decodable {
        struct AspectRatio: Decodable { let width: Int; let height: Int }

        let thumb: URL
        let fullsize: URL
        let alt: String
        let aspectRatio: AspectRatio?

        var timelineImage: TimelineImage {
            TimelineImage(
                thumbnailURL: thumb,
                fullsizeURL: fullsize,
                altText: alt,
                width: aspectRatio?.width,
                height: aspectRatio?.height
            )
        }
    }

    struct GalleryImage: Decodable {
        let thumbnail: URL
        let fullsize: URL
        let alt: String
        let aspectRatio: Image.AspectRatio?

        var timelineImage: TimelineImage {
            TimelineImage(
                thumbnailURL: thumbnail,
                fullsizeURL: fullsize,
                altText: alt,
                width: aspectRatio?.width,
                height: aspectRatio?.height
            )
        }
    }

    struct External: Decodable {
        let uri: URL?
        let thumb: URL?
        let title: String?
        let description: String?
    }

    struct UpdateSeenRequest: Encodable {
        let seenAt: Date
    }
}

private extension JSONEncoder {
    static var notificationEncoder: JSONEncoder {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .custom { date, encoder in
            var container = encoder.singleValueContainer()
            // Round the cutoff up to a millisecond so formatting never leaves the
            // notification just beyond the server's seen timestamp.
            let milliseconds = (date.timeIntervalSince1970 * 1_000).rounded(.up)
            let cutoff = Date(timeIntervalSince1970: milliseconds / 1_000 + 0.0001)
            try container.encode(cutoff.formatted(.iso8601
                .year().month().day().dateSeparator(.dash)
                .time(includingFractionalSeconds: true).timeSeparator(.colon)
                .timeZone(separator: .colon)))
        }
        return encoder
    }
}
