import Foundation
import Observation

/// The cache paints immediately. Only explicit picker changes are queued for the private Space.
@MainActor
@Observable
final class SocialTerminologyStore {
    private let viewer: String
    private let defaults: UserDefaults
    private let client: () async throws -> PersonalSpaceClient
    private var cached: SocialTerminology
    private var pending: [String: String]
    private let pendingKey: String
    private let feedKey: String
    private var cachedFeedPosts: Bool
    private var pendingFeedPosts: Bool?
    private var hasChanges: Bool { !pending.isEmpty || pendingFeedPosts != nil }
    private var saving = false
    private(set) var revision = 0
    private(set) var syncNotice: String?

    init(viewer: String, defaults: UserDefaults = .standard, client: @escaping () async throws -> PersonalSpaceClient) {
        let key = "the-social-wire.saved-feed-posts.v1.\(viewer)"
        feedKey = key
        let queuedFeedPosts = defaults.object(forKey: key + ".pending") as? Bool
        pendingFeedPosts = queuedFeedPosts
        cachedFeedPosts = queuedFeedPosts ?? (defaults.object(forKey: key) as? Bool) ?? true
        self.viewer = viewer
        self.defaults = defaults
        self.client = client
        let local = SocialTerminology.load(for: viewer, defaults: defaults)
        cached = local
        pendingKey = "the-social-wire.social-terminology.pending.v1.\(viewer)"
        let queued = defaults.dictionary(forKey: pendingKey) as? [String: String] ?? [:]
        pending = local.fields.filter { queued[$0.key] == $0.value }
    }

    var savedFeedPosts: Bool {
        get { cachedFeedPosts }
        set {
            guard newValue != cachedFeedPosts else { return }
            revision += 1
            cachedFeedPosts = newValue
            pendingFeedPosts = newValue
            defaults.set(newValue, forKey: feedKey + ".pending")
            defaults.set(newValue, forKey: feedKey)
            Task { await flush() }
        }
    }

    var selection: SocialTerminology {
        get { cached }
        set {
            guard newValue != cached else { return }
            let old = cached.fields
            for (key, value) in newValue.fields where old[key] != value {
                pending[key] = value
            }
            revision += 1
            cached = newValue
            cached.save(for: viewer, defaults: defaults)
            defaults.set(pending, forKey: pendingKey)
            Task { await flush() }
        }
    }

    func receive(_ value: JSONValue?, savedFeedPosts: Bool? = nil, at requestedRevision: Int) {
        guard requestedRevision == revision else { return }
        cachedFeedPosts = pendingFeedPosts ?? savedFeedPosts ?? true
        defaults.set(cachedFeedPosts, forKey: feedKey)
        let fields = value?.object?.compactMapValues(\.string) ?? [:]
        cached = SocialTerminology.resolve(fields.merging(pending) { _, local in local })
        cached.save(for: viewer, defaults: defaults)
        if hasChanges { Task { await flush() } }
    }

    func flush() async {
        guard !saving, hasChanges else { return }
        saving = true
        defer { saving = false }
        do {
            let personal = try await client()
            guard personal.did == viewer else { return }
            while hasChanges {
                let feedChange = pendingFeedPosts
                let changes = pending
                var merged: [String: String] = [:]
                let written = try await personal.updatePrivatePreferences { current in
                    let now = DateFormatters.string()
                    var record = current ?? ["$type": .string(PDSRecordService.preferences), "createdAt": .string(now)]
                    var terms = record["socialTerminology"]?.object ?? [:]
                    for (key, value) in changes { terms[key] = .string(value) }
                    merged = terms.compactMapValues(\.string)
                    if !changes.isEmpty { record["socialTerminology"] = .object(terms) }
                    if let feedChange { record["savedFeedPosts"] = .bool(feedChange) }
                    guard record != current else { return nil }
                    record["updatedAt"] = .string(now)
                    return record
                }
                guard written else {
                    syncNotice = "Saved on This Device. Your Account Doesn’t Support Personal Spaces."
                    return
                }
                revision += 1
                if pendingFeedPosts == feedChange {
                    pendingFeedPosts = nil
                    defaults.removeObject(forKey: feedKey + ".pending")
                }
                pending = pending.filter { changes[$0.key] != $0.value }
                defaults.set(pending, forKey: pendingKey)
                cached = SocialTerminology.resolve(merged.merging(pending) { _, local in local })
                cached.save(for: viewer, defaults: defaults)
                syncNotice = nil
            }
        } catch {
            syncNotice = "Saved on This Device. Sync Will Retry When You Return."
        }
    }
}
