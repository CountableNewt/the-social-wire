import Foundation
import Observation
import ReadStateCore

/// One viewer's podcast library. Subscriptions, progress and settings live in the
/// personal Space; public shows come from the AppView catalog and private feeds are
/// read per request. Playback, downloads and silence analysis stay on device.
@MainActor
@Observable
final class PodcastLibraryModel {
    static let requiredScopes: Set<String> = [
        PersonalSpaceClient.podcastScope,
        "repo:app.thesocialwire.podcast.clip?action=create&action=update&action=delete",
    ]

    struct ShowEpisodes: Sendable {
        var episodes: [PodcastEpisode] = []
        var cursor: String?
        var show: PodcastShow?
        var isLoading = false
        var error: String?
    }

    let viewer: String
    let player = PodcastPlaybackController()
    let downloads: PodcastDownloadStore
    private(set) var subscriptions: [PodcastSubscription] = []
    private(set) var shows: [String: PodcastShow] = [:]
    private(set) var episodes: [String: ShowEpisodes] = [:]
    private(set) var progress: [String: PodcastProgress] = [:]
    private(set) var settings = PodcastSettings()
    private(set) var isLoading = false
    private(set) var hasLoaded = false
    var errorMessage: String?
    private(set) var silenceStatus: SilenceStatus = .off

    enum SilenceStatus: Sendable { case off, analyzing, active, unavailable }

    @ObservationIgnored private let gateway: SocialWireGatewayClient
    @ObservationIgnored private let xrpc: XRPCClient
    @ObservationIgnored private let auth: ATProtoOAuthService
    @ObservationIgnored private var silenceCache: [String: [PodcastSilenceInterval]] = [:]
    @ObservationIgnored private var silenceTask: Task<Void, Never>?
    @ObservationIgnored private lazy var cache = PodcastEpisodeCache(viewer: viewer)

    init(viewer: String, gateway: SocialWireGatewayClient, xrpc: XRPCClient, auth: ATProtoOAuthService) {
        self.viewer = viewer
        self.gateway = gateway
        self.xrpc = xrpc
        self.auth = auth
        downloads = PodcastDownloadStore(viewer: viewer)
        player.onProgress = { [weak self] id, position, completed in self?.saveProgress(episodeID: id, position: position, completed: completed) }
        player.onFinished = { [weak self] episode in self?.finished(episode) }
    }

    var requiresAuthorization: Bool {
        guard let session = auth.session, session.did == viewer else { return false }
        return !OAuthScopePermissions.grants(session.scope, contain: Self.requiredScopes, actorDID: viewer)
    }

    private var catalog: PodcastCatalogClient { PodcastCatalogClient(gateway: gateway, viewer: viewer) }

    private func store() async throws -> PodcastSpaceStore {
        try auth.requireScopes(Self.requiredScopes)
        let space = try await xrpc.personalSpaceClient()
        guard space.did == viewer else { throw ReadStateSyncFailure.accountChanged }
        return PodcastSpaceStore(space: space)
    }

    func title(for subscription: PodcastSubscription) -> String {
        subscription.showId.flatMap { shows[$0]?.title } ?? episodes[subscription.rkey]?.show?.title ?? subscription.title
    }

    func artwork(for subscription: PodcastSubscription) -> String? {
        subscription.showId.flatMap { shows[$0]?.artworkUrl } ?? episodes[subscription.rkey]?.show?.artworkUrl ?? subscription.artworkUrl
    }

#if DEBUG
    /// Local-only sample data for verifying podcast navigation without repository writes.
    func configureGridFixture() {
        subscriptions = (1...8).map { index in
            PodcastSubscription(
                rkey: "fixture-show-\(index)", kind: index == 2 ? "private" : "public",
                showId: "fixture-show-\(index)", feedUrl: "https://example.test/feed-\(index)",
                title: index == 3 ? "A Podcast With a Longer Title About Science and Everyday Discoveries" : "Sample Podcast \(index)",
                artworkUrl: nil, createdAt: "2026-12-20T00:00:00Z"
            )
        }
        episodes = Dictionary(uniqueKeysWithValues: subscriptions.map { subscription in
            let episode = PodcastEpisode(
                id: "\(subscription.rkey)-episode", showId: subscription.rkey,
                title: "Latest Episode of \(subscription.title)", description: "A sample episode for navigation checks.",
                publishedAt: "2026-12-20T00:00:00Z", audioUrl: "https://example.test/audio.mp3",
                audioMimeType: "audio/mpeg", durationSeconds: 1800, artworkUrl: nil,
                showArtworkUrl: nil, guid: nil, visibility: nil, chapterSourceUrl: nil,
                chapters: nil, transcripts: nil
            )
            return (subscription.rkey, ShowEpisodes(episodes: [episode]))
        })
        errorMessage = nil
        hasLoaded = true
    }
#endif

    // MARK: Library

    func load() async {
        guard !isLoading else { return }
        isLoading = true
        defer { isLoading = false; hasLoaded = true }
        do {
            let store = try await store()
            let rows = try await store.subscriptions()
            subscriptions = rows
            let publicIDs = rows.compactMap { $0.kind == "public" ? $0.showId : nil }
            if !publicIDs.isEmpty {
                let reply = try await catalog.putSubscriptions(publicIDs)
                for show in reply.shows { shows[show.id] = show }
                // A new environment may not know a show yet; resolve it from the stored feed.
                for id in reply.missing.prefix(10) {
                    guard let row = rows.first(where: { $0.showId == id }) else { continue }
                    if let page = try? await catalog.resolve(row.feedUrl) { shows[id] = page.show }
                }
            }
            async let loadedProgress = store.progress()
            async let loadedSettings = store.settings()
            progress = (try? await loadedProgress) ?? progress
            if let value = try? await loadedSettings { apply(value) }
            errorMessage = nil
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func loadEpisodes(for subscription: PodcastSubscription, more: Bool = false) async {
        var state = episodes[subscription.rkey] ?? ShowEpisodes()
        guard !state.isLoading, !more || state.cursor != nil else { return }
        state.isLoading = true
        state.error = nil
        episodes[subscription.rkey] = state
        do {
            if subscription.isPrivate {
                let page = try await catalog.resolvePrivate(subscription.feedUrl, cursor: more ? state.cursor : nil)
                state.show = page.show
                state.episodes = (more ? state.episodes : []) + page.episodes
                state.cursor = page.cursor
            } else if let showID = subscription.showId {
                let page = try await catalog.episodes(showID: shows[showID]?.id ?? showID, cursor: more ? state.cursor : nil)
                state.episodes = (more ? state.episodes : []) + page.episodes
                state.cursor = page.cursor
            }
        } catch {
            state.error = error.localizedDescription
        }
        state.isLoading = false
        episodes[subscription.rkey] = state
    }

    /// Adds a public feed, AT-URI or handle. Throws `PodcastPrivateFeedError` for credential-bearing feeds.
    func subscribe(_ url: String, asPrivate: Bool = false, refresh: Bool = true) async throws {
        let login = auth.loginIdentity
        let store = try await store()
        let now = ISO8601DateFormatter().string(from: .now)
        let page = try await (asPrivate ? catalog.resolvePrivate(url) : catalog.resolve(url))
        try Task.checkCancellation()
        guard auth.loginIdentity == login, auth.session?.did == viewer else {
            throw ReadStateSyncFailure.accountChanged
        }
        let subscription = PodcastSubscription(
            kind: asPrivate ? "private" : "public", showId: asPrivate ? nil : page.show.id,
            feedUrl: asPrivate ? url : page.show.feedUrl ?? page.show.sourceUri ?? url,
            title: page.show.title, artworkUrl: page.show.artworkUrl, createdAt: now
        )
        if !asPrivate {
            let publicIDs = Set(subscriptions.compactMap { $0.isPrivate ? nil : $0.showId })
            guard publicIDs.contains(page.show.id) || publicIDs.count < PodcastOPML.maximumPublicShows else {
                throw SocialWireError.badResponse(String(localized: "Your library can hold up to 500 public podcasts."))
            }
        }
        let saved = try await store.save(subscription)
        guard auth.loginIdentity == login else { throw ReadStateSyncFailure.accountChanged }
        subscriptions.removeAll { $0.rkey == saved.rkey }
        subscriptions.append(saved)
        if !asPrivate { shows[page.show.id] = page.show }
        if refresh { await load() }
    }

    func requireCurrentViewer() throws {
        guard auth.session?.did == viewer else { throw ReadStateSyncFailure.accountChanged }
    }

    func unsubscribe(_ subscription: PodcastSubscription) async {
        do {
            try await store().delete(subscription)
            subscriptions.removeAll { $0.rkey == subscription.rkey }
            episodes[subscription.rkey] = nil
            let remaining = subscriptions.compactMap { $0.kind == "public" ? $0.showId : nil }
            _ = try? await catalog.putSubscriptions(remaining)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func search(_ text: String) async throws -> [PodcastDirectoryCandidate] { try await catalog.search(text) }
    func chapters(for episode: PodcastEpisode) async throws -> [PodcastChapter] { try await catalog.chapters(for: episode) }
    func transcript(for episode: PodcastEpisode) async throws -> PodcastTranscript? {
        let order = ["json", "vtt", "srt", "subrip", "html", "plain"]
        let sorted = (episode.transcripts ?? []).sorted { left, right in
            (order.firstIndex { left.type.lowercased().contains($0) } ?? order.count) < (order.firstIndex { right.type.lowercased().contains($0) } ?? order.count)
        }
        guard let reference = sorted.first else { return nil }
        return try await catalog.transcript(reference)
    }

    // MARK: Playback

    func play(_ episode: PodcastEpisode, showTitle: String) {
        if player.episode?.id == episode.id { player.play(); return }
        cache.remember([episode], showTitle: showTitle)
        let saved = progress[episode.id]
        let resume = saved.map { !$0.completed && $0.positionMs > 5_000 ? $0.positionSeconds : 0 } ?? 0
        player.load(episode, localURL: downloads.localURL(for: episode), resume: resume, showTitle: showTitle)
        prepareSilence(for: episode)
        if saved == nil {
            Task { [weak self] in
                guard let self, let remote = try? await self.store().progress(for: episode.id), !remote.completed,
                      remote.positionMs > 5_000, self.player.episode?.id == episode.id, self.player.position < 5 else { return }
                self.progress[episode.id] = remote
                self.player.seek(remote.positionSeconds)
            }
        }
    }

    private func saveProgress(episodeID: String, position: Double, completed: Bool) {
        guard let episode = player.episode, episode.id == episodeID, position.isFinite else { return }
        let total = player.duration > 0 ? player.duration : episode.durationSeconds
        let done = completed || (total.map { $0 - position < 30 && position > 60 } ?? false)
        let row = PodcastProgress(episodeId: episode.id, showId: episode.showId, positionMs: done ? 0 : Int(position * 1000),
            durationMs: total.map { Int($0 * 1000) }, completed: done, updatedAt: ISO8601DateFormatter().string(from: .now))
        progress[episode.id] = row
        Task { [weak self] in try? await self?.store().write(row) }
    }

    private func prepareSilence(for episode: PodcastEpisode) {
        silenceTask?.cancel()
        player.silenceIntervals = []
        player.removesSilence = settings.skipSilence
        guard settings.skipSilence else { silenceStatus = .off; return }
        if let cached = silenceCache[episode.id] { player.silenceIntervals = cached; silenceStatus = .active; return }
        guard let local = downloads.localURL(for: episode) else { silenceStatus = .unavailable; return }
        silenceStatus = .analyzing
        silenceTask = Task { [weak self] in
            let intervals = try? await Task.detached(priority: .utility) { try await PodcastSilenceAnalyzer.analyze(local) }.value
            guard let self, !Task.isCancelled, self.player.episode?.id == episode.id else { return }
            if let intervals {
                self.silenceCache[episode.id] = intervals
                self.player.silenceIntervals = intervals
                self.silenceStatus = .active
            } else {
                self.silenceStatus = .unavailable
            }
        }
    }

    // MARK: Settings and Up Next

    private func apply(_ value: PodcastSettings) {
        settings = value
        player.speed = value.speed
        player.skipBackSeconds = value.backInterval
        player.skipForwardSeconds = value.forwardInterval
        player.removesSilence = value.skipSilence
    }

    func updateSettings(_ change: (inout PodcastSettings) -> Void) {
        var next = settings
        change(&next)
        let skipChanged = next.skipSilence != settings.skipSilence
        apply(next.normalized())
        if skipChanged, let episode = player.episode { prepareSilence(for: episode) }
        let snapshot = settings
        Task { [weak self] in try? await self?.store().write(snapshot) }
    }

    func isQueued(_ episode: PodcastEpisode) -> Bool { settings.queue.contains { $0.episodeId == episode.id } }

    func enqueue(_ episode: PodcastEpisode, showTitle: String) {
        cache.remember([episode], showTitle: showTitle)
        updateSettings { $0.queue = ($0.queue.filter { $0.episodeId != episode.id } + [PodcastQueueItem(episodeId: episode.id, showId: episode.showId)]).suffix(PodcastSettings.maximumQueue).map { $0 } }
    }

    func dequeue(_ episodeID: String) {
        updateSettings { $0.queue.removeAll { $0.episodeId == episodeID } }
    }

    func moveQueue(from source: IndexSet, to destination: Int) {
        updateSettings { $0.queue.move(fromOffsets: source, toOffset: destination) }
    }

    /// Queued episodes this device knows; private ones come from the local cache only.
    var queuedEpisodes: [(episode: PodcastEpisode, showTitle: String)] {
        settings.queue.compactMap { item in cache.entry(item.episodeId).map { ($0.episode, $0.showTitle ?? "") } }
    }

    private func finished(_ episode: PodcastEpisode) {
        guard let next = queuedEpisodes.first(where: { $0.episode.id != episode.id }) else { return }
        dequeue(next.episode.id)
        play(next.episode, showTitle: next.showTitle)
    }

    // MARK: Clips

    func publishedClips() async throws -> [PodcastPublishedClip] {
        try auth.requireScopes(Self.requiredScopes)
        let page: ListRecordsResponse<JSONValue> = try await xrpc.listRecords(repo: viewer, collection: PodcastClipPublisher.collection, limit: 50, authorized: true)
        return page.records.compactMap { record in
            guard let value = record.value.object, let title = value["title"]?.string, let created = value["createdAt"]?.string else { return nil }
            return PodcastPublishedClip(uri: record.uri, rkey: record.uri.split(separator: "/").last.map(String.init) ?? "", title: title,
                showTitle: value["show"]?.object?["title"]?.string ?? "", episodeTitle: value["episode"]?.object?["title"]?.string ?? "", createdAt: created)
        }
    }

    func deleteClip(_ clip: PodcastPublishedClip) async throws {
        try await xrpc.deleteRecord(collection: PodcastClipPublisher.collection, rkey: clip.rkey, expectedViewer: viewer)
    }

    func publisher() -> PodcastClipPublisher { PodcastClipPublisher(xrpc: xrpc, viewer: viewer) }

    /// Stops playback and removes this viewer's downloads, for sign-out.
    func tearDown(removingDownloads: Bool) {
        silenceTask?.cancel()
        player.reset()
        if removingDownloads { downloads.deleteAll(); cache.clear() }
    }
}
