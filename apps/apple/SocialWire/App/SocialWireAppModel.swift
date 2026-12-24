import Foundation
import LatrKit
import Observation
import ReadStateCore
import SwiftData

@Observable
@MainActor
final class SocialWireAppModel {
    let authService: ATProtoOAuthService
    let resolver: ATProtoResolver
    let xrpc: XRPCClient
    let pds: PDSRecordService
    let sembleRecords: SembleRecordService
    let publicationsService: PublicationService
    let userInputFeedbackService: UserInputFeedbackService
    private let rss = RSSService()
    let gateway: SocialWireGatewayClient
    let loginMigration = PersonalSpaceLoginMigration()
    private(set) var migrationSessionID = UUID()
    @ObservationIgnored private var migrationTask: Task<Void, Never>?
    let scheduledContentPrivacy = ScheduledContentPrivacy()
#if os(iOS)
    @ObservationIgnored private var linkedActors: DelegatedAccountsModel?
    func delegatedAccounts(for did: String) -> DelegatedAccountsModel {
        if let linkedActors, linkedActors.ownerDID == did { return linkedActors }
        let model = DelegatedAccountsModel(ownerDID: did, currentOwnerDID: { [weak self] in self?.viewerDID })
        model.reloadLinkedAccounts()
        linkedActors = model
        return model
    }
#endif
    let standardReaderLists: StandardReaderListsModel
    @ObservationIgnored private var readerSessionIdentity: ReaderSessionIdentity
    let readStateSync: PDSReadStateSyncService
    private let latrGateway: LatrGatewayClient
    private var readerCacheCoordinator: ReaderCacheCoordinator?
    private var savedPreviewCache = SavedLinkPreviewCache()
    private var savedPreviewCacheViewerDID: String?
    private var savedLinksSnapshotViewerDID: String?
    private var savedLinksPrewarmTask: Task<Void, Never>?
    private var savedLinksPrewarmID = UUID()
    private let savedLinksRefreshCoordinator = SavedLinksRefreshCoordinator()
    private var savedPreviewRequests: Set<String> = []
    private var attemptedBookmarkMigration = false
    private var savedTagSelectionViewerDid: String?

    private static let preferencesSyncCacheKey = "v1/sync/preferences"
    private static let lastSelectedPublicationKey = "the-social-wire.last-selected-publication-id"

    var folders: [RepoRecord<FolderRecord>] = []
    var publicationPrefs: [String: RepoRecord<PublicationPrefsRecord>] = [:]
    var savedLinks: [MergedLatrSave] = []
    var archivedSavedLinks: [MergedLatrSave] = []
    private(set) var readAgeRevision = 0
    var readAtByEntryId: [String: Date] = [:] {
        didSet { readAgeRevision &+= 1 }
    }
    var entries: [EntryListItem] = [] {
        didSet {
            readAgeRevision &+= 1
            rememberAggregateFeedSnapshot()
        }
    }
    var selectedPublication: DiscoveredPublication?
    var selectedEntry: EntryDetail?
    var selectedSavedLink: MergedLatrSave?
    var pendingKeyboardSection: NewsRootSection?
#if os(iOS)
    var isGlobalPostComposerPresented = false
#endif
    var sembleCollections: [SembleCollectionSummary] = []
    var sembleCollection: SembleCollectionSummary?
    var sembleItems: [SembleCollectionItem] = []
    var selectedSembleItem: SembleCollectionItem?
    var sembleConnections: [SembleConnection] = []
    var pendingSembleSaveRetry: SembleSaveRetryState?
    var isLoadingSemble = false
    var sembleCollectionUnavailable = false
    var sembleCollectionLoadFailed = false
    var selectedSavedSourceKey: String?
    var selectedSavedTag: String?
    var savedTagMutationProgress: SavedTagMutationProgress?
    var isMutatingSavedTags = false
    var selectedSidebar: SidebarSelection?
    var feedSelection: FeedSelection = .topLevel(.subscribed)
    var publicationSidebarTab: PublicationSidebarTab = .subscribed
    var readerListSource: ReaderListSource = .subscribed
    var sidebarSubscribedFeedExpanded = false
    var sidebarFollowingFeedExpanded = false
    var sidebarFoldersSectionExpanded = false
    var sidebarSubscribedPublicationsSectionExpanded = false
    var sidebarFollowingPublicationsSectionExpanded = false
    var sidebarExpandedFolderRkeys: Set<String> = []
    var viewerProfile: ActorProfileResponse?
    var readerFilter: ReaderFilter = .all
    var isLoading = false
    var isLoadingEntries = false
    var isLoadingMoreEntries = false
    /// Explicit feed refresh in flight (pull to refresh); `nil` when idle.
    var feedRefreshProgress: FeedRefreshProgress?
    /// Result of the last explicit feed refresh, shown briefly in the feed footer.
    var feedRefreshStatus: String?
    /// Bootstrap NDJSON stream in flight (sidebar may still paint from cache).
    var sidebarFetching = false
    /// Folder publication rows not yet merged from stream phase two.
    var folderPublicationsLoading = false
    /// True once a cached or streamed sidebar snapshot has been applied this session.
    var hasSidebarSnapshot = false
    var errorMessage: String?
    private(set) var isSignedIn = false
    private(set) var hasCompletedSessionRestore = false
    /// Next AppView page cursor for the active publication entry list (`nil` when exhausted).
    private var entriesNextCursor: String? {
        didSet { rememberAggregateFeedSnapshot() }
    }
    /// Lexical account preferences returned by **`app.thesocialwire.sync.getPreferences`** (optional read-later hints).
    var personalSpaceCleanupPending = false
    var preferencesFromGateway: PreferencesRecord?
    var feedPreferences: ReaderFeedPreferences = .defaults
    private(set) var primaryTabFeeds = NewsPrimaryFeed.defaultFeeds
    private(set) var isSavingDiscoveryFeedVisibility = false
    private(set) var discoveryFeedSaveError: String?
    private(set) var recommendedStandardSiteDocumentURIs = Set<String>()
    private(set) var likeRecordURIByEntryID: [String: String] = [:]
    private(set) var repostRecordURIByEntryID: [String: String] = [:]
    private var articleSocialStateLoadingKeys = Set<String>()
    private var articleSocialStateContextID = UUID()
    /// Entry id currently open under **Unread** filter — `markRead` is deferred until navigation away.
    private var unreadDeferredEntryId: String?
    /// Bumped when publication selection clears the reader; stale `selectEntry` tasks must not reopen it.
    private var entrySelectionGeneration = 0
    private var readerNavigationRevision = 0
    private var readerRequestRevision = 0
    private var sidebarRefreshRevision = 0
    private var restoredFeedViewerDID: String?
    private var pendingRestorationRevision: Int?

    private func invalidateReaderRequests() {
        readerNavigationRevision += 1
        readerRequestRevision += 1
        entrySelectionGeneration += 1
        isLoadingEntries = false
        isLoadingMoreEntries = false
    }

    private func beginReaderRequest() -> ReaderFeedRequestContext {
        readerRequestRevision += 1
        isLoadingEntries = false
        isLoadingMoreEntries = false
        return ReaderFeedRequestContext(
            revision: readerRequestRevision, viewerDID: viewerDID,
            selection: feedSelection, filter: readerFilter
        )
    }

    private func ownsReaderRequest(_ context: ReaderFeedRequestContext) -> Bool {
        !Task.isCancelled && isCurrentReaderRequest(context)
    }

    private func isCurrentReaderRequest(_ context: ReaderFeedRequestContext) -> Bool {
        context.revision == readerRequestRevision
            && context.viewerDID == viewerDID
            && context.selection == feedSelection && context.filter == readerFilter
    }
    /// AppView scope keys from **`app.thesocialwire.publication.getSidebar`**.
    private var sidebarScopesByPublicationId: [String: PublicationAppViewScopeDTO] = [:]
    /// Server unread counts keyed by publication id (sidebar projection + optional refresh).
    private var unreadCountsByPublicationId: [String: Int] = [:]
    private var unreadCountsGeneration: Int64?
    private var unreadCountsAccuracy: String?
    private var unreadCountsCountedAt: String?
    private var sidebarSectionGenerations: [String: Int64] = [:]
    /// Cached sidebar section unread totals (recomputed when counts or folder membership change).
    private(set) var foldersSectionUnreadCount = 0
    private(set) var subscribedUnfolderedSectionUnreadCount = 0
    private(set) var folderUnreadCountsByRkey: [String: Int] = [:]
    private(set) var followingSectionUnreadCount = 0
    /// Dedupes pagination triggers when the last filtered row re-appears during fast scroll.
    private var entriesPaginationTriggeredForEntryId: String?
    /// Set false when the connected API host does not expose AppView routes.
    private var appViewRoutesAvailable = true

    private var gatewaySubscribedUnfoldered: [DiscoveredPublication] = []
    private var gatewayMyPublications: [DiscoveredPublication] = []
    private var gatewayFollowingTab: [DiscoveredPublication] = []
    private var gatewayAllPublicationRows: [DiscoveredPublication] = []
    @ObservationIgnored private var publicationByNormalizedId: [String: DiscoveredPublication] = [:]
    private var gatewayFolderMap: [String: [DiscoveredPublication]] = [:]
    private var cachedPriorityProjection: PublicationSidebarResponseDTO?
    private var cachedFolderSections: [PublicationFolderSectionDTO]?
    private var cachedFolderRows: [SidebarPublicationRowDTO]?
    private var sidebarExpandedKeysViewerDid: String?
    private var isLoadingSidebarExpandedKeys = false
    private let sidebarProjection = SidebarProjectionStore()
    private let sidebarUnread = SidebarUnreadController()
    private let bootstrapCoordinator = BootstrapStreamCoordinator()
    private var bootstrapSelectionNavigationRevision = 0
    private var bootstrapSawSidebarSection = false
    private var bootstrapCompletedAt: Date?
    @ObservationIgnored private var aggregateFeedSnapshots = AggregateFeedSnapshotCache()
    private var pendingRestoredFeedSelection: FeedSelection?
    private(set) var sidebarTreeViewModel = SidebarTreeViewModel(
        folders: [],
        folderPublications: [:],
        unfoldered: [],
        following: [],
        unreadByPublicationId: [:],
        foldersSectionUnread: 0,
        publicationsSectionUnread: 0,
        followingSectionUnread: 0,
        folderUnreadByRkey: [:],
        loadingFlags: SidebarLoadingFlags(
            sidebarFetching: false,
            folderPublicationsLoading: false,
            hasSidebarSnapshot: false
        )
    )

    private struct SidebarLayoutRollback {
        let folders: [RepoRecord<FolderRecord>]
        let folderMap: [String: [DiscoveredPublication]]
        let subscribedUnfoldered: [DiscoveredPublication]
        let publicationPrefs: [String: RepoRecord<PublicationPrefsRecord>]
    }

    init(
        authService: ATProtoOAuthService = ATProtoOAuthService(),
        gatewayTransport: (@Sendable (URLRequest) async throws -> (Data, URLResponse))? = nil,
        gatewayURLSession: URLSession = .shared,
        latrURLSession: URLSession = .shared,
        xrpcTransport: (@Sendable (URLRequest) async throws -> (Data, URLResponse))? = nil,
        initialReaderListSource: ReaderListSource? = nil
    ) {
        self.authService = authService
        resolver = ATProtoResolver()
        if let xrpcTransport {
            xrpc = XRPCClient(auth: authService, resolver: resolver, transport: xrpcTransport)
        } else {
            xrpc = XRPCClient(auth: authService, resolver: resolver)
        }
        pds = PDSRecordService(xrpc: xrpc)
        sembleRecords = SembleRecordService(xrpc: xrpc)
        publicationsService = PublicationService(xrpc: xrpc)
        userInputFeedbackService = UserInputFeedbackService(auth: authService, xrpc: xrpc)
        gateway = SocialWireGatewayClient(auth: authService, urlSession: gatewayURLSession, transport: gatewayTransport, xrpc: xrpc)
        readerSessionIdentity = ReaderSessionIdentity(session: authService.session, loginIdentity: authService.loginIdentity)
        standardReaderLists = StandardReaderListsModel(gateway: gateway, xrpc: xrpc)
        readStateSync = PDSReadStateSyncService(xrpc: xrpc, gateway: gateway)
        latrGateway = LatrGatewayClient(auth: authService, urlSession: latrURLSession)
        authService.setSessionChangeHandler { [weak self] session in
            if let self, !self.readerSessionIdentity.matches(session: session, loginIdentity: self.authService.loginIdentity) {
                self.migrationSessionID = self.authService.loginIdentity
                self.migrationTask?.cancel()
                self.migrationTask = nil
                self.loginMigration.reset()
                self.readStateSync.reset()
                self.scheduledContentPrivacy.reset()
#if os(iOS)
                self.linkedActors = nil
#endif
                self.invalidateReaderRequests()
                self.sidebarRefreshRevision += 1
                self.restoredFeedViewerDID = nil
                self.pendingRestoredFeedSelection = nil
                self.pendingRestorationRevision = nil
                self.bootstrapCoordinator.reset()
                self.resetSavedLinkSessionState()
                self.isLoading = false
                self.sidebarFetching = false
                self.folderPublicationsLoading = false
            }
            self?.articleSocialStateContextID = UUID()
            self?.articleSocialStateLoadingKeys = []
            self?.isSignedIn = session != nil
            self?.standardReaderLists.bind(viewer: session?.did)
            if let self {
                self.readerSessionIdentity = ReaderSessionIdentity(session: session, loginIdentity: self.authService.loginIdentity)
            }
        }
        readerFilter = ReaderFilter.loadSaved()
        applyReaderListSource(initialReaderListSource ?? ReaderListSourceStorage.load(), persist: false)
        readStateSync.onPendingChanged = { [weak self] viewer in
            guard let self, self.viewerDID == viewer else { return }
            for (uri, state) in self.readStateSync.pendingExactOverrides {
                if state == .read { self.readAtByEntryId[uri] = self.readAtByEntryId[uri] ?? Date.distantPast }
                else { self.readAtByEntryId.removeValue(forKey: uri) }
            }
        }
        readStateSync.onSynchronized = { [weak self] viewer in
            guard let self, self.viewerDID == viewer else { return }
            await self.refreshSidebarUnreadCounts(force: true)
            guard self.viewerDID == viewer else { return }
            await self.refreshActivePublicationFeedIfNeeded(skipEnroll: true)
        }
    }

    /// Call once SwiftData injects **`ModelContext`** (see **`RootView`**).
    func configureReaderPersistence(modelContext: ModelContext) {
        guard readerCacheCoordinator == nil else { return }
        readerCacheCoordinator = ReaderCacheCoordinator(modelContext: modelContext)
        if let viewerDid = viewerDID {
            restoreSavedLinksSnapshot(viewerDID: viewerDid)
            restoreCachedSidebarSnapshot(viewerDid: viewerDid)
            loadSidebarExpandedKeys(for: viewerDid)
            restoreLastSelectedPublicationEntriesIfCached()
        }
    }

    var viewerDID: String? {
        authService.session?.did
    }

    var isSembleReadLaterEnabled: Bool {
        preferencesFromGateway?.readLaterService == "semble"
    }

    var configuredSembleCollectionURI: String? {
        preferencesFromGateway?.readLaterConnections?["semble"]?.collectionUri
    }

    var configuredSembleCollectionName: String? {
        preferencesFromGateway?.readLaterConnections?["semble"]?.collectionName
    }

    var savedTabTitle: String {
        guard isSembleReadLaterEnabled else { return "Saved" }
        return sembleCollection?.name ?? configuredSembleCollectionName ?? "Semble"
    }

    var savedTabCount: Int {
        isSembleReadLaterEnabled
            ? (sembleCollection?.cardCount ?? sembleItems.count)
            : savedLinks.count
    }

    var needsSembleConfiguration: Bool {
        isSembleReadLaterEnabled &&
            (configuredSembleCollectionURI == nil || sembleCollectionUnavailable)
    }

    var visibleReaderListSources: [ReaderListSource] {
        feedPreferences.visibleFeeds
    }

    func showsTopLevelFeedUnreadCount(for source: ReaderListSource) -> Bool {
        feedPreferences.showsUnreadCount(for: source)
    }

    func isTopLevelFeedSelected(_ source: ReaderListSource) -> Bool {
        feedSelection == .topLevel(source)
    }

    func topLevelUnreadCount(for source: ReaderListSource) -> Int {
        switch source {
        case .readLater:
            savedLinks.filter { save in
                guard let subjectUri = save.subjectUri else { return true }
                return readAtByEntryId[subjectUri] == nil && save.lastOpenedAt == nil
            }.count
        case .archive:
            archivedSavedLinks.filter { save in
                guard let subjectUri = save.subjectUri else { return true }
                return readAtByEntryId[subjectUri] == nil && save.lastOpenedAt == nil
            }.count
        case .subscribed:
            sumUnread(for: subscribedPublications)
        case .following:
            sumUnread(for: followingTabPublications)
        }
    }

    private var useAppViewEntryTimelines: Bool {
        appViewRoutesAvailable
    }

    var allPublicationRows: [DiscoveredPublication] {
        gatewayAllPublicationRows
    }

    var subscribedPublications: [DiscoveredPublication] {
        gatewaySubscribedPublicationsList()
    }

    var myPublications: [DiscoveredPublication] {
        gatewayMyPublications
    }

    var subscribedUnfolderedPublications: [DiscoveredPublication] {
        gatewaySubscribedUnfoldered
    }

    var followingTabPublications: [DiscoveredPublication] {
        gatewayFollowingTab
    }

    func publicationsForSidebarTab(_ tab: PublicationSidebarTab) -> [DiscoveredPublication] {
        switch tab {
        case .subscribed: subscribedUnfolderedPublications
        case .following: followingTabPublications
        }
    }

    func publicationsForBulkRead(tab: PublicationSidebarTab) -> [DiscoveredPublication] {
        switch tab {
        case .subscribed:
            publicationsForBulkRead(list: .subscribed)
        case .following:
            publicationsForBulkRead(list: .following)
        }
    }

    func publicationsForBulkRead(list: ReaderListSource) -> [DiscoveredPublication] {
        switch list {
        case .readLater, .archive:
            return []
        case .subscribed:
            var seen = Set<String>()
            var list: [DiscoveredPublication] = []
            for folder in folders {
                for publication in publications(in: folder) where seen.insert(publication.publicationId).inserted {
                    list.append(publication)
                }
            }
            for publication in subscribedUnfolderedPublications where seen.insert(publication.publicationId).inserted {
                list.append(publication)
            }
            return list
        case .following:
            return followingTabPublications
        }
    }

    func publicationsForAllListsBulkRead() -> [DiscoveredPublication] {
        var seen = Set<String>()
        var merged: [DiscoveredPublication] = []
        for publication in publicationsForBulkRead(list: .subscribed) + publicationsForBulkRead(list: .following)
            where seen.insert(publication.publicationId).inserted {
            merged.append(publication)
        }
        return merged
    }

    func cachedEntryIdsForBulkRead(publications: [DiscoveredPublication]) -> [String] {
        let publicationIds = publications.map(\.publicationId)
        return PublicationUnreadCountLookup.distinctCachedEntryIds(
            coordinator: readerCacheCoordinator,
            publicationIds: publicationIds
        )
    }

    func cachedEntryIds(for scope: ReaderMarkReadScope) -> [String] {
        switch scope {
        case .allLists:
            cachedEntryIdsForBulkRead(publications: publicationsForAllListsBulkRead())
        case .list(let source):
            cachedEntryIdsForBulkRead(publications: publicationsForBulkRead(list: source))
        case .folder(let folderRkey):
            cachedEntryIdsForBulkRead(publications: gatewayFolderMap[folderRkey] ?? [])
        case .publication(let publicationId):
            PublicationUnreadCountLookup.distinctCachedEntryIds(
                coordinator: readerCacheCoordinator,
                publicationIds: [publicationId]
            )
        case .entry, .unavailable:
            []
        }
    }

    func isMarkReadDisabled(for scope: ReaderMarkReadScope) -> Bool {
        switch scope {
        case .unavailable:
            return true
        case .entry(let entryId):
            return readAtByEntryId[entryId] != nil
        case .allLists, .list, .folder, .publication:
            return !bulkScopeHasUnread(scope)
        }
    }

    private func bulkScopeHasUnread(_ scope: ReaderMarkReadScope) -> Bool {
        let publications = publicationsAffected(by: scope)
        if publications.contains(where: { displayUnreadCount(publicationId: $0.publicationId) > 0 }) {
            return true
        }
        return cachedEntryIds(for: scope).contains { readAtByEntryId[$0] == nil }
    }

    func markRead(for scope: ReaderMarkReadScope) async {
        switch scope {
        case .unavailable:
            return
        case .entry(let entryId):
            await markReadIfNeeded(entryId: entryId)
        case .allLists, .list, .folder, .publication:
            guard useAppViewEntryTimelines else { return }
            let scopes = gatewayMarkAllReadScopes(for: scope)
            guard !scopes.isEmpty else { return }

            guard let viewer = viewerDID else { return }
            do {
                if try await readStateUsesPDS() {
                    let cachedIds = cachedEntryIds(for: scope)
                    for gatewayScope in scopes {
                        let selection = try await readStateSync.setScope(viewer: viewer, scope: gatewayScope,
                            previewSubjectUris: cachedIds)
                        guard viewerDID == viewer else { return }
                        let readAt = DateFormatters.date(from: selection.actedAt) ?? Date()
                        var readMap = readAtByEntryId
                        for entryId in selection.previewSubjectUris ?? [] { readMap[entryId] = readAt }
                        readAtByEntryId = readMap
                    }
                    clearUnreadCounts(for: publicationsAffected(by: scope))
                    unreadDeferredEntryId = nil
                    sidebarUnread.bumpReadRevision()
                    return
                }
            } catch { if viewerDID == viewer { errorMessage = error.localizedDescription }; return }
            let entryIds = cachedEntryIds(for: scope).filter { readAtByEntryId[$0] == nil }
            let readAt = Date()
            let savedUnreadCounts = unreadCountsByPublicationId
            let savedReadAtByEntryId = readAtByEntryId

            clearUnreadCounts(for: publicationsAffected(by: scope))
            var readMap = readAtByEntryId
            for entryId in entryIds { readMap[entryId] = readAt }
            readAtByEntryId = readMap
            unreadDeferredEntryId = nil

            do {
                for gatewayScope in scopes {
                    try await writeAllRead(scope: gatewayScope)
                }
                await refreshSidebarUnreadCounts(
                    publicationIds: publicationsAffected(by: scope).map(\.publicationId)
                )
            } catch {
                guard viewerDID == viewer else { return }
                unreadCountsByPublicationId = savedUnreadCounts
                readAtByEntryId = savedReadAtByEntryId
                markAppViewUnavailableIfNeeded(error)
                // Mark-all-read is an automatic side effect of navigation; failures roll back the
                // optimistic counts above without interrupting the user with a modal alert.
            }
        }
    }

    func readAgeOptions(
        for scope: ReaderMarkReadScope,
        onOptions: @escaping @MainActor ([FeedReadAgeOption]) -> Void
    ) async throws -> [FeedReadAgeOption] {
        let scopes = gatewayMarkAllReadScopes(for: scope)
        guard scopes.count == 1, let gatewayScope = scopes.first else { return [] }
        return try await gateway.fetchReadAgeOptions(scope: gatewayScope, onOptions: onOptions).options
    }

    func markRead(for scope: ReaderMarkReadScope, before: String) async throws {
        let scopes = gatewayMarkAllReadScopes(for: scope)
        guard scopes.count == 1, let gatewayScope = scopes.first else { return }
        let viewer = viewerDID
        let result = try await writeReadBefore(scope: gatewayScope, before: before)
        guard viewerDID == viewer else { return }
        guard let readAt = DateFormatters.date(from: result.readAt) else {
            throw SocialWireError.badResponse("The read confirmation contained an invalid date.")
        }
        var readMap = readAtByEntryId
        for entryID in result.entryIds where readMap[entryID] == nil {
            readMap[entryID] = readAt
        }
        readAtByEntryId = readMap
        if let deferred = unreadDeferredEntryId, result.entryIds.contains(deferred) {
            unreadDeferredEntryId = nil
        }
        sidebarUnread.bumpReadRevision()
        // Partial marking must preserve newer unread entries and reconcile exact server counts.
        applySectionUnreadCounts(result.unreadCounts, publicationIds: Array(result.unreadCounts.keys))
        await refreshSidebarUnreadCounts(
            publicationIds: publicationsAffected(by: scope).map(\.publicationId),
            force: true
        )
    }

    func markUnread(for scope: ReaderMarkReadScope) async {
        guard useAppViewEntryTimelines else { return }
        let entryIds: [String]
        switch scope {
        case .unavailable:
            return
        case .entry(let entryId):
            entryIds = readAtByEntryId[entryId] == nil ? [] : [entryId]
        case .allLists, .list, .folder, .publication:
            entryIds = cachedEntryIds(for: scope).filter { readAtByEntryId[$0] != nil }
        }
        guard !entryIds.isEmpty, let viewer = viewerDID else { return }

        do {
            if try await readStateUsesPDS() {
                try await readStateSync.setExact(viewer: viewer, subjectUris: entryIds, state: .unread,
                    actedAt: DateFormatters.string())
                guard viewerDID == viewer else { return }
                // One assignment and one count pass: per-entry updates rebuilt the sidebar each time.
                var readMap = readAtByEntryId
                for entryId in entryIds { readMap.removeValue(forKey: entryId) }
                readAtByEntryId = readMap
                adjustUnreadCounts(entryIds: entryIds, delta: 1)
                sidebarUnread.bumpReadRevision()
                return
            }
        } catch { errorMessage = error.localizedDescription; return }

        // No batch delete exists, so run a bounded number of deletes concurrently.
        let gateway = gateway
        var deleted: [String] = []
        await withTaskGroup(of: (String, Error?).self) { group in
            var pending = entryIds.makeIterator()
            func addNext() {
                guard let entryId = pending.next() else { return }
                group.addTask {
                    do {
                        try await gateway.deleteReadMark(subjectUri: entryId, expectedViewer: viewer)
                        return (entryId, nil)
                    } catch {
                        return (entryId, error)
                    }
                }
            }
            for _ in 0 ..< 8 { addNext() }
            while let (entryId, error) = await group.next() {
                if let error { markAppViewUnavailableIfNeeded(error) } else { deleted.append(entryId) }
                addNext()
            }
        }
        guard viewerDID == viewer else { return }
        var readMap = readAtByEntryId
        for entryId in deleted { readMap.removeValue(forKey: entryId) }
        readAtByEntryId = readMap
        adjustUnreadCounts(entryIds: deleted, delta: 1)
        sidebarUnread.bumpReadRevision()
        await refreshSidebarUnreadCounts(
            publicationIds: publicationsAffected(by: scope).map(\.publicationId)
        )
    }

    var filteredEntries: [EntryListItem] {
        guard readerListSource.supportsReadState else { return entries }
        return switch readerFilter {
        case .all: entries
        case .unread: entries.filter { readAtByEntryId[$0.entryId] == nil }
        }
    }

    var canLoadMoreEntries: Bool {
        guard let entriesNextCursor else { return false }
        return !entriesNextCursor.isEmpty
    }

    var hasSelectedArticleFeed: Bool {
        if selectedPublication != nil { return true }
        switch feedSelection {
        case .topLevel(.subscribed), .topLevel(.following), .folder, .standardList:
            return true
        default:
            return false
        }
    }

    /// Pull to refresh: asks the server to check every publication in the feed, with progress.
    func pullToRefreshSelectedArticleFeed() async {
        guard useAppViewEntryTimelines, let scope = feedRefreshScope else {
            await refreshSelectedArticleFeed()
            return
        }
        await streamFeedRefresh(kind: scope.kind, id: scope.id)
    }

    func refreshSelectedArticleFeed() async {
        if let publication = selectedPublication {
            await loadEntries(for: publication, forceNetworkRefresh: true)
            return
        }
        switch feedSelection {
        case .topLevel(.subscribed):
            await loadAggregateFeed(kind: "subscribed")
        case .topLevel(.following):
            await loadAggregateFeed(kind: "following")
        case .folder(let rkey):
            await loadAggregateFeed(kind: "folder", id: rkey)
        case .standardList(let uri):
            await loadAggregateFeed(kind: "list", id: uri)
        default:
            break
        }
    }

    private var feedRefreshScope: (kind: String, id: String?)? {
        if let publication = selectedPublication { return ("publication", publication.publicationId) }
        return Self.aggregateFeedScope(for: feedSelection)
    }

    /// Streams `refreshFeed` so the footer can show per-publication progress, repainting the
    /// visible feed (at most once a second) as publications report new articles.
    private func streamFeedRefresh(kind: String, id: String?) async {
        let startingIds = Set(entries.map(\.entryId))
        feedRefreshStatus = nil
        feedRefreshProgress = FeedRefreshProgress()
        defer { feedRefreshProgress = nil }
        var lastPaint = ContinuousClock.now
        var dirty = false
        var unavailable = 0
        do {
            try await gateway.refreshFeed(kind: kind, id: id) { [self] event in
                switch event {
                case let .started(total):
                    feedRefreshProgress = FeedRefreshProgress(completed: 0, total: total)
                case let .publication(publication):
                    feedRefreshProgress = FeedRefreshProgress(completed: publication.completed, total: publication.total)
                    if publication.indexed > 0 { dirty = true }
                    if dirty, ContinuousClock.now - lastPaint >= .seconds(1) {
                        dirty = false
                        lastPaint = .now
                        await refreshActivePublicationFeedIfNeeded(skipEnroll: true)
                    }
                case let .done(_, _, count):
                    unavailable = count
                case .unknown:
                    break
                }
            }
        } catch is CancellationError {
            return
        } catch {
            markAppViewUnavailableIfNeeded(error)
            await refreshActivePublicationFeedIfNeeded(skipEnroll: true)
            feedRefreshStatus = "Couldn’t Refresh — Pull to Try Again"
            return
        }
        // Counters were reconciled before `done`; paint and recount once more.
        await refreshActivePublicationFeedIfNeeded(skipEnroll: true)
        await refreshSidebarUnreadCounts(force: true)
        let newCount = entries.lazy.filter { !startingIds.contains($0.entryId) }.count
        if newCount > 0 {
            feedRefreshStatus = "\(newCount) New \(newCount == 1 ? "Article" : "Articles")"
        } else if unavailable > 0 {
            feedRefreshStatus = "Up to Date — Some Sources Unavailable"
        } else {
            feedRefreshStatus = "Up to Date"
        }
    }

    func loadSelectedArticleFeedIfNeeded() async {
        guard hasSelectedArticleFeed, entries.isEmpty, !isLoadingEntries else { return }
        await refreshSelectedArticleFeed()
    }

    var effectiveReadLaterServiceId: String {
        ReadLaterServiceCatalog.defaultServiceId
    }

    func unreadCachedBadge(for publication: DiscoveredPublication) -> Int {
        displayUnreadCount(publicationId: publication.publicationId)
    }

  /// AppView baseline reconciled with cached feed rows and local read state.
  private func displayUnreadCount(publicationId: String) -> Int {
    sidebarUnread.displayCount(
      publicationId: publicationId,
      readAtByEntryId: readAtByEntryId,
      coordinator: readerCacheCoordinator
    )
  }

  private func unreadAccuracyRank(_ accuracy: String?) -> Int {
    switch accuracy {
    case "exact": 2
    case "estimated": 1
    default: 0
    }
  }

  private func shouldApplyUnreadCountsSnapshot(generation: Int64?, accuracy: String?) -> Bool {
    guard let generation else { return true }
    if let current = unreadCountsGeneration, generation < current {
      return false
    }
    if unreadCountsGeneration == generation {
      return unreadAccuracyRank(accuracy) >= unreadAccuracyRank(unreadCountsAccuracy)
    }
    return true
  }

  private func applyUnreadCountMetadata(
    generation: Int64?,
    accuracy: String?,
    countedAt: String?
  ) {
    unreadCountsGeneration = generation ?? unreadCountsGeneration
    unreadCountsAccuracy = accuracy ?? unreadCountsAccuracy
    unreadCountsCountedAt = countedAt ?? unreadCountsCountedAt
  }

  private func markUnreadCountsOptimistic() {
    let now = Int64(Date().timeIntervalSince1970 * 1000)
    unreadCountsGeneration = max(now, (unreadCountsGeneration ?? 0) + 1)
    unreadCountsAccuracy = "estimated"
    unreadCountsCountedAt = DateFormatters.string(from: Date())
  }

  private func adjustUnreadCount(publicationId: String, delta: Int) {
    markUnreadCountsOptimistic()
    sidebarUnread.adjustCount(publicationId: publicationId, delta: delta)
    unreadCountsByPublicationId = sidebarUnread.unreadCountsByPublicationId
    cachedPriorityProjection = sidebarUnread.cachedPriorityProjection
    rebuildSidebarTreeViewModel()
  }

  private func adjustUnreadCount(
    publicationId: String,
    entryId: String,
    delta: Int
  ) {
    if sidebarUnread.shouldDeferBaselineDelta(
      publicationId: publicationId,
      entryId: entryId,
      coordinator: readerCacheCoordinator
    ) {
      sidebarUnread.bumpReadRevision()
      markUnreadCountsOptimistic()
      rebuildSidebarTreeViewModel()
      return
    }
    adjustUnreadCount(publicationId: publicationId, delta: delta)
  }

  /// Bulk form of `adjustUnreadCount(publicationId:entryId:delta:)` with the same per-entry
  /// rules, but one cache read per publication and one sidebar rebuild for the whole batch.
  private func adjustUnreadCounts(entryIds: [String], delta: Int) {
    guard !entryIds.isEmpty else { return }
    var cachedIdsByKey: [String: Set<String>] = [:]
    func cachedEntryIds(_ cacheKey: String) -> Set<String> {
      if let hit = cachedIdsByKey[cacheKey] { return hit }
      let ids = Set(((try? readerCacheCoordinator?.publicationEntries(cacheKey)) ?? nil)?.map(\.entryId) ?? [])
      cachedIdsByKey[cacheKey] = ids
      return ids
    }

    // Same precedence as `publicationId(for:)`: the selected feed, then the first sidebar
    // row whose cached entries contain it, then the selected publication.
    let loadedIds = Set(entries.map(\.entryId))
    var publicationByEntry: [String: String] = [:]
    var unresolved = Set(entryIds)
    if let selectedPublication {
      for entryId in unresolved where loadedIds.contains(entryId) {
        publicationByEntry[entryId] = selectedPublication.publicationId
      }
      unresolved.subtract(publicationByEntry.keys)
    }
    for publication in gatewayAllPublicationRows where !unresolved.isEmpty {
      let cacheKeys = [
        publication.publicationId,
        normalizeATRepoParam(publication.publicationId),
        canonicalPublicationAtUriKey(publication.publicationId),
      ].compactMap { $0 }
      let cached = cacheKeys.reduce(into: Set<String>()) { $0.formUnion(cachedEntryIds($1)) }
      for entryId in unresolved where cached.contains(entryId) {
        publicationByEntry[entryId] = publication.publicationId
      }
      unresolved.subtract(cached)
    }
    if let fallback = selectedPublication?.publicationId {
      for entryId in unresolved { publicationByEntry[entryId] = fallback }
    }

    var deltaByPublication: [String: Int] = [:]
    var deferred = false
    for (entryId, publicationId) in publicationByEntry {
      // Mirrors `SidebarUnreadController.shouldDeferBaselineDelta`.
      let isCached = PublicationUnreadCountLookup.cacheKeys(for: publicationId)
        .contains { cachedEntryIds($0).contains(entryId) }
      if readerCacheCoordinator != nil && isCached {
        deferred = true
      } else {
        deltaByPublication[publicationId, default: 0] += delta
      }
    }
    guard deferred || !deltaByPublication.isEmpty else { return }
    if deferred { sidebarUnread.bumpReadRevision() }
    markUnreadCountsOptimistic()
    for (publicationId, publicationDelta) in deltaByPublication {
      sidebarUnread.adjustCount(publicationId: publicationId, delta: publicationDelta)
    }
    unreadCountsByPublicationId = sidebarUnread.unreadCountsByPublicationId
    cachedPriorityProjection = sidebarUnread.cachedPriorityProjection
    rebuildSidebarTreeViewModel()
  }

  private func publicationId(for entryId: String) -> String? {
    if let selectedPublication,
       entries.contains(where: { $0.entryId == entryId })
    {
      return selectedPublication.publicationId
    }
    if let publication = gatewayAllPublicationRows.first(where: { publication in
      let cacheKeys = [
        publication.publicationId,
        normalizeATRepoParam(publication.publicationId),
        canonicalPublicationAtUriKey(publication.publicationId),
      ].compactMap { $0 }
      return cacheKeys.contains { cacheKey in
        (try? readerCacheCoordinator?.publicationEntries(cacheKey))?
          .contains(where: { $0.entryId == entryId }) == true
      }
    }) {
      return publication.publicationId
    }
    return selectedPublication?.publicationId
  }

    private func sidebarPublicationIds() -> [String] {
        Array(
            Set(
                gatewayAllPublicationRows.map(\.publicationId)
                    + gatewayMyPublications.map(\.publicationId)
                    + gatewaySubscribedUnfoldered.map(\.publicationId)
                    + gatewayFollowingTab.map(\.publicationId)
            )
        )
    }

    private func applyStreamUnreadCounts(
        _ counts: [String: Int],
        replacePublicationIds: [String]? = nil,
        generation: Int64? = nil,
        accuracy: String? = nil,
        countedAt: String? = nil
    ) {
        applyFetchedUnreadCounts(
            counts,
            publicationIds: replacePublicationIds ?? sidebarPublicationIds(),
            generation: generation,
            accuracy: accuracy,
            countedAt: countedAt
        )
    }

    private func applyFetchedUnreadCounts(
        _ counts: [String: Int],
        publicationIds: [String],
        generation: Int64? = nil,
        accuracy: String? = nil,
        countedAt: String? = nil
    ) {
        guard !(readStateSync.isPDSAuthoritative && readStateSync.pendingCount > 0) else { return }
        guard shouldApplyUnreadCountsSnapshot(generation: generation, accuracy: accuracy) else {
            return
        }
        sidebarUnread.cachedPriorityProjection = cachedPriorityProjection
        sidebarUnread.applyFetchedCounts(counts, publicationIds: publicationIds)
        unreadCountsByPublicationId = sidebarUnread.unreadCountsByPublicationId
        cachedPriorityProjection = sidebarUnread.cachedPriorityProjection
        applyUnreadCountMetadata(
            generation: generation,
            accuracy: accuracy,
            countedAt: countedAt
        )
        refreshSidebarUnreadSumCaches()
    }

    @ObservationIgnored private var launchStartedAt: Date?

    func restoreSession() async {
        launchStartedAt = Date()
        await authService.restoreSession()
        hasCompletedSessionRestore = true

    }

    func signIn(handle: String) async {
        do {
            errorMessage = nil
            try await authService.signIn(handle: handle)

        } catch {
            errorMessage = ATProtoOAuthService.isUserCancellation(error)
                ? nil
                : error.localizedDescription
        }
    }

    func prepareSignedInSession() async {
        guard let viewer = viewerDID, loginMigration.status != .ready else { return }
        if let migrationTask { await migrationTask.value; return }
        loginMigration.reset()
        let identity = authService.loginIdentity
        let task = Task { await self.prepareSignedInSession(viewer: viewer, identity: identity) }
        migrationTask = task
        await task.value
        if authService.loginIdentity == identity { migrationTask = nil }
    }

    private func prepareSignedInSession(viewer: String, identity: UUID) async {
        do {
            let client = try await xrpc.personalSpaceClient()
            guard viewerDID == viewer, authService.loginIdentity == identity, client.did == viewer else { return }
            let drafts = ArticleDraftSpaceMigration(client: client) { method, query, body in
                try await self.gateway.draftMigrationRequest(method, query: query, body: body, viewer: viewer)
            }
            let ready = await loginMigration.run(client: client, prepareDrafts: drafts.hasFrozenDrafts,
                importDrafts: drafts.importFrozenDrafts, historyIsPrivate: {
                    try await self.readStateSync.verifiedMigrationStatus(client: client)
                }, recoverHistory: {
                    client.retryPublicCleanup(collection: "app.thesocialwire.readStateChunk")
                    client.retryPublicCleanup(collection: "app.thesocialwire.readState")
                    try await self.readStateSync.verifySpaceMigration(viewer: viewer)
                }, migrateSchedules: { try await ScheduledContentPrivacy.check(self.gateway, xrpc: self.xrpc, did: viewer) })
            if ready, viewerDID == viewer, authService.loginIdentity == identity { await refreshAll() }
        } catch {
            if viewerDID == viewer, authService.loginIdentity == identity { loginMigration.fail(error) }
        }
    }

    func signOut() {
        invalidateReaderRequests()
        sidebarRefreshRevision += 1
        restoredFeedViewerDID = nil
        pendingRestoredFeedSelection = nil
        pendingRestorationRevision = nil
        readStateSync.reset()
        readAtByEntryId = [:]
        authService.signOut()
        folders = []
        publicationPrefs = [:]
        sidebarScopesByPublicationId = [:]
        unreadCountsByPublicationId = [:]
        unreadCountsGeneration = nil
        unreadCountsAccuracy = nil
        unreadCountsCountedAt = nil
        sidebarSectionGenerations = [:]
        foldersSectionUnreadCount = 0
        subscribedUnfolderedSectionUnreadCount = 0
        folderUnreadCountsByRkey = [:]
        followingSectionUnreadCount = 0
        entriesPaginationTriggeredForEntryId = nil
        gatewaySubscribedUnfoldered = []
        gatewayMyPublications = []
        gatewayFollowingTab = []
        gatewayAllPublicationRows = []
        gatewayFolderMap = [:]
        appViewRoutesAvailable = true
        resetSavedLinkSessionState()
        entries = []
        selectedEntry = nil
        selectedPublication = nil
        selectedSavedLink = nil
        sembleCollections = []
        sembleCollection = nil
        sembleItems = []
        selectedSembleItem = nil
        sembleConnections = []
        pendingSembleSaveRetry = nil
        isLoadingSemble = false
        selectedSavedSourceKey = nil
        selectedSavedTag = nil
        savedTagSelectionViewerDid = nil
        savedTagMutationProgress = nil
        isMutatingSavedTags = false
        selectedSidebar = nil
        standardReaderLists.bind(viewer: nil)
        feedSelection = .topLevel(.subscribed)
        viewerProfile = nil
        preferencesFromGateway = nil
        feedPreferences = .defaults
        discoveryFeedSaveError = nil
        recommendedStandardSiteDocumentURIs = []
        likeRecordURIByEntryID = [:]
        repostRecordURIByEntryID = [:]
        articleSocialStateLoadingKeys = []
        unreadDeferredEntryId = nil
        sidebarFetching = false
        folderPublicationsLoading = false
        hasSidebarSnapshot = false
        cachedPriorityProjection = nil
        stopProactiveFeedRefreshLoop()
        aggregateFeedSnapshots.removeAll()
        cachedFolderSections = nil
        cachedFolderRows = nil
        sidebarExpandedKeysViewerDid = nil
        sidebarSubscribedFeedExpanded = false
        sidebarFollowingFeedExpanded = false
        sidebarFoldersSectionExpanded = false
        sidebarSubscribedPublicationsSectionExpanded = false
        sidebarFollowingPublicationsSectionExpanded = false
        sidebarExpandedFolderRkeys = []
        sidebarProjection.reset()
        sidebarUnread.reset()
        bootstrapCoordinator.reset()
        bootstrapCompletedAt = nil
        rebuildSidebarTreeViewModel()
    }

    func toggleSidebarFolderExpanded(rkey: String) {
        if sidebarExpandedFolderRkeys.contains(rkey) {
            sidebarExpandedFolderRkeys.remove(rkey)
        } else {
            sidebarExpandedFolderRkeys.insert(rkey)
        }
        persistSidebarExpandedKeysIfLoaded()
    }

    func noteSidebarExpandedPresentationChanged() {
        persistSidebarExpandedKeysIfLoaded()
    }

    private func localPortableValues(for viewer: String) -> [String: JSONValue] {
        var values: [String: JSONValue] = [:]
#if os(iOS)
        values = SocialSettingsStore.store(for: viewer).settings.portableValues
#endif
        if let keys = SidebarExpandedKeysStorage.keys(for: viewer) {
            values["sidebarExpandedKeys"] = .array(keys.map(JSONValue.string))
        }
        return values
    }

    @ObservationIgnored private var portableSyncTask: Task<Void, Never>?

    func schedulePortableSync(for viewer: String) {
        guard viewerDID == viewer else { return }
        let key = "the-social-wire.portable-baseline.v1:" + viewer
        let defaults = UserDefaults.standard
        let local = localPortableValues(for: viewer)
        // Persist the comparison point before going online so offline edits survive restart.
        let baseline = defaults.data(forKey: key).flatMap {
            try? JSONDecoder().decode([String: JSONValue].self, from: $0)
        } ?? local
        defaults.set(try? JSONEncoder().encode(baseline), forKey: key)
        portableSyncTask?.cancel()
        portableSyncTask = Task { [weak self] in
            do {
                try await Task.sleep(for: .milliseconds(250))
                guard let self, self.viewerDID == viewer else { return }
                let space = try await self.xrpc.personalSpaceClient()
                guard space.did == viewer, !Task.isCancelled else { return }
                var result: [String: JSONValue] = [:]
                let supported = try await space.updatePrivatePreferences { current in
                    let merged = Self.mergePortableValues(local, baseline: baseline, current: current ?? [:])
                    result = merged
                    guard merged != (current ?? [:]) else { return nil }
                    let now = JSONValue.string(DateFormatters.string())
                    var record = merged
                    record["$type"] = .string(PDSRecordService.preferences)
                    record["createdAt"] = current?["createdAt"] ?? now
                    record["updatedAt"] = now
                    return record
                }
                guard supported, !Task.isCancelled, self.viewerDID == viewer,
                      self.localPortableValues(for: viewer) == local else { return }
#if os(iOS)
                let store = SocialSettingsStore.store(for: viewer)
                if store.settings.portableValues != result.filter({ ["verification", "socialSettings", "savedFeedPosts"].contains($0.key) }) {
                    store.settings.applyPortableValues(result)
                    try store.container.mainContext.save()
                }
#endif
                if let keys = result["sidebarExpandedKeys"]?.array, keys.allSatisfy({ $0.string != nil }) {
                    SidebarExpandedKeysStorage.replaceKeys(keys.compactMap(\.string), for: viewer)
                    self.loadSidebarExpandedKeys(for: viewer)
                }
                defaults.set(try JSONEncoder().encode(self.localPortableValues(for: viewer)), forKey: key)
            } catch {
                // Keep the last baseline and local edits for the next foreground sync.
            }
        }
    }

    static func mergePortableValues(
        _ local: [String: JSONValue], baseline: [String: JSONValue], current: [String: JSONValue]
    ) -> [String: JSONValue] {
        var merged = current
        for (key, value) in local {
            if key == "socialSettings", let fields = value.object, var remote = current[key]?.object {
                for (name, field) in fields where remote[name] == nil || baseline[key]?.object?[name] != field {
                    remote[name] = field
                }
                merged[key] = .object(remote)
            } else if key == "verification", let fields = value.object {
                let previous = baseline[key]?.object ?? [:]
                if var remote = current[key]?.object {
                    guard previous != fields else { continue }
                    for name in ["includesBlueskyVerification", "verifiesJerry"] where previous[name] != fields[name] {
                        remote[name] = fields[name]
                    }
                    let trusted = "trustedVerifierDIDs"
                    if previous[trusted] != fields[trusted] {
                        remote[trusted] = mergeMembership(fields[trusted], previous[trusted], remote[trusted])
                    }
                    let colors = "verifierColors"
                    let oldColors = previous[colors]?.object ?? [:]
                    let newColors = fields[colors]?.object ?? [:]
                    var palette = remote[colors]?.object ?? [:]
                    for issuer in Set(oldColors.keys).union(newColors.keys) where oldColors[issuer] != newColors[issuer] {
                        palette[issuer] = newColors[issuer]
                    }
                    let allowed = Set(remote[trusted]?.array?.compactMap(\.string) ?? []).union(["bluesky"])
                    palette = palette.filter { allowed.contains($0.key) }
                    remote[colors] = palette.isEmpty ? nil : .object(palette)
                    merged[key] = .object(remote)
                } else if current[key] == nil {
                    // Leave room for another client's legacy choices on a fresh Apple install.
                    let defaults: [String: JSONValue] = [
                        "includesBlueskyVerification": .bool(true), "trustedVerifierDIDs": .array([])
                    ]
                    if fields != defaults || (previous != defaults && !previous.isEmpty) { merged[key] = value }
                }
            } else if key == "sidebarExpandedKeys", current[key] != nil {
                if baseline[key] != value { merged[key] = mergeMembership(value, baseline[key], current[key]) }
            } else if key == "savedFeedPosts", current[key] != nil {
                // Baselines saved before this setting existed mean the default, not a local edit.
                if (baseline[key] ?? .bool(true)) != value { merged[key] = value }
            } else if current[key] == nil || baseline[key] != value {
                merged[key] = value
            }
        }
        return merged
    }

    /// Replay only local additions and removals, retaining the other client's ordering.
    private static func mergeMembership(_ local: JSONValue?, _ previous: JSONValue?, _ remote: JSONValue?) -> JSONValue {
        let before = Set(previous?.array?.compactMap(\.string) ?? [])
        let after = local?.array?.compactMap(\.string) ?? []
        let removed = before.subtracting(after)
        var seen = Set<String>()
        let candidates = (remote?.array?.compactMap(\.string) ?? []) + after.filter { !before.contains($0) }
        return .array(candidates.filter { !removed.contains($0) && seen.insert($0).inserted }.map(JSONValue.string))
    }

    private func loadSidebarExpandedKeys(for viewerDid: String) {
        isLoadingSidebarExpandedKeys = true
        defer { isLoadingSidebarExpandedKeys = false }

        sidebarExpandedKeysViewerDid = viewerDid
        let snapshot = SidebarExpandedKeysStorage.load(viewerDid: viewerDid)
        sidebarSubscribedFeedExpanded = snapshot.subscribedFeedExpanded
        sidebarFollowingFeedExpanded = snapshot.followingFeedExpanded
        sidebarFoldersSectionExpanded = snapshot.foldersSectionExpanded
        sidebarSubscribedPublicationsSectionExpanded = snapshot.subscribedPublicationsSectionExpanded
        sidebarFollowingPublicationsSectionExpanded = snapshot.followingPublicationsSectionExpanded
        sidebarExpandedFolderRkeys = snapshot.expandedFolderRkeys
    }

    private func persistSidebarExpandedKeysIfLoaded() {
        guard !isLoadingSidebarExpandedKeys else { return }
        guard let viewerDID, sidebarExpandedKeysViewerDid == viewerDID else { return }

        SidebarExpandedKeysStorage.save(
            viewerDid: viewerDID,
            snapshot: SidebarExpandedSnapshot(
                subscribedFeedExpanded: sidebarSubscribedFeedExpanded,
                followingFeedExpanded: sidebarFollowingFeedExpanded,
                foldersSectionExpanded: sidebarFoldersSectionExpanded,
                subscribedPublicationsSectionExpanded: sidebarSubscribedPublicationsSectionExpanded,
                followingPublicationsSectionExpanded: sidebarFollowingPublicationsSectionExpanded,
                expandedFolderRkeys: sidebarExpandedFolderRkeys
            )
        )
        schedulePortableSync(for: viewerDID)
    }

    private func migrateSidebarFolderExpandKey(oldRkey: String, newRkey: String) {
        guard oldRkey != newRkey else { return }

        if sidebarExpandedFolderRkeys.contains(oldRkey) {
            sidebarExpandedFolderRkeys.remove(oldRkey)
            sidebarExpandedFolderRkeys.insert(newRkey)
        }

        if let viewerDID {
            SidebarExpandedKeysStorage.migrateFolderExpandKey(
                viewerDid: viewerDID,
                oldRkey: oldRkey,
                newRkey: newRkey
            )
        }
    }

    func sumUnread(for publications: [DiscoveredPublication]) -> Int {
        sumUnreadCount(for: publications, unreadCount: unreadCachedBadge(for:))
    }

    func folderUnreadCount(rkey: String) -> Int {
        folderUnreadCountsByRkey[rkey] ?? 0
    }

    private func refreshSidebarUnreadSumCaches() {
        sidebarUnread.refreshSectionSums(
            folders: folders,
            folderMap: gatewayFolderMap,
            subscribedUnfoldered: subscribedUnfolderedPublications,
            following: followingTabPublications,
            displayCount: { publication in
                displayUnreadCount(publicationId: publication.publicationId)
            }
        )
        subscribedUnfolderedSectionUnreadCount = sidebarUnread.subscribedUnfolderedSectionUnreadCount
        followingSectionUnreadCount = sidebarUnread.followingSectionUnreadCount
        folderUnreadCountsByRkey = sidebarUnread.folderUnreadCountsByRkey
        foldersSectionUnreadCount = sidebarUnread.foldersSectionUnreadCount
        rebuildSidebarTreeViewModel()
    }

    private func rebuildSidebarTreeViewModel() {
        rebuildPublicationLookup()
        var unreadByPublicationId: [String: Int] = [:]
        for publication in gatewayAllPublicationRows {
            unreadByPublicationId[publication.publicationId] = displayUnreadCount(
                publicationId: publication.publicationId
            )
        }
        sidebarTreeViewModel = SidebarTreeViewModel(
            folders: folders,
            folderPublications: gatewayFolderMap,
            unfoldered: subscribedUnfolderedPublications,
            following: followingTabPublications,
            unreadByPublicationId: unreadByPublicationId,
            foldersSectionUnread: foldersSectionUnreadCount,
            publicationsSectionUnread: subscribedUnfolderedSectionUnreadCount,
            followingSectionUnread: followingSectionUnreadCount,
            folderUnreadByRkey: folderUnreadCountsByRkey,
            loadingFlags: SidebarLoadingFlags(
                sidebarFetching: sidebarFetching,
                folderPublicationsLoading: folderPublicationsLoading,
                hasSidebarSnapshot: hasSidebarSnapshot
            )
        )
    }

    func openMyPublications() {
        invalidateReaderRequests()
        selectedSidebar = .myPublications
        selectedPublication = nil
        selectedEntry = nil
        selectedSavedLink = nil
        selectedSavedSourceKey = nil
        entries = []
    }

    func selectReaderListSource(_ source: ReaderListSource) {
        readerNavigationRevision += 1
        pendingRestoredFeedSelection = nil
        pendingRestorationRevision = nil
        if let viewerDID {
            FeedSelectionStorage.save(.topLevel(source), viewerDid: viewerDID)
        }
        guard readerListSource != source || feedSelection != .topLevel(source)
                || selectedPublication != nil else { return }
        selectedEntry = nil
        unreadDeferredEntryId = nil
        applyReaderListSource(source, persist: true)
    }

    private func applyReaderListSource(_ source: ReaderListSource, persist: Bool) {
        let changesScope = feedSelection != .topLevel(source) || selectedPublication != nil
        if changesScope { invalidateReaderRequests() }
        readerListSource = source
        feedSelection = .topLevel(source)
        selectedSavedSourceKey = nil
        if persist {
            ReaderListSourceStorage.save(source)
            if let viewerDID {
                FeedSelectionStorage.save(feedSelection, viewerDid: viewerDID)
            }
        }

        switch source {
        case .readLater, .archive:
            selectedSidebar = .saved
            selectedPublication = nil
            selectedSavedLink = nil
            if changesScope { entries = [] }
            Task { await refreshSavedLinks(force: false) }
        case .subscribed:
            publicationSidebarTab = .subscribed
            selectedSidebar = nil
            selectedPublication = nil
            selectedSavedLink = nil
            if changesScope { entries = [] }
            if persist, changesScope {
                let revision = readerNavigationRevision
                Task {
                    guard revision == readerNavigationRevision else { return }
                    await loadAggregateFeed(kind: "subscribed")
                }
            }
        case .following:
            publicationSidebarTab = .following
            selectedSidebar = nil
            selectedPublication = nil
            selectedSavedLink = nil
            if changesScope { entries = [] }
            if persist, changesScope {
                let revision = readerNavigationRevision
                Task {
                    guard revision == readerNavigationRevision else { return }
                    await loadAggregateFeed(kind: "following")
                }
            }
        }
    }

    func selectFolderFeed(folderRkey: String) async {
        let changesScope = feedSelection != .folder(folderRkey)
        prepareForPublicationSelection()
        readerListSource = .subscribed
        publicationSidebarTab = .subscribed
        feedSelection = .folder(folderRkey)
        if let viewerDID {
            FeedSelectionStorage.save(feedSelection, viewerDid: viewerDID)
        }
        selectedSidebar = nil
        selectedPublication = nil
        if changesScope { entries = [] }
        await loadAggregateFeed(kind: "folder", id: folderRkey)
    }

    func selectStandardReaderList(_ list: StandardReaderList) async {
        let changesScope = feedSelection != .standardList(list.uri)
        prepareForPublicationSelection()
        readerListSource = .subscribed
        publicationSidebarTab = .subscribed
        feedSelection = .standardList(list.uri)
        if let viewerDID {
            FeedSelectionStorage.save(feedSelection, viewerDid: viewerDID)
        }
        selectedSidebar = nil
        selectedPublication = nil
        if changesScope { entries = [] }
        await loadAggregateFeed(kind: "list", id: list.uri)
    }

    private func loadAggregateFeed(
        kind: String,
        id: String? = nil,
        cursor: String? = nil
    ) async {
        let expectedSelection: FeedSelection
        switch kind {
        case "subscribed": expectedSelection = .topLevel(.subscribed)
        case "following": expectedSelection = .topLevel(.following)
        case "folder": expectedSelection = .folder(id ?? "")
        case "list": expectedSelection = .standardList(id ?? "")
        default: return
        }
        guard feedSelection == expectedSelection else { return }
        if cursor == nil, entries.isEmpty,
           let snapshot = aggregateFeedSnapshots.snapshot(for: expectedSelection, filter: readerFilter) {
            // Paint the last rows for this feed, then prepend its fresh first page without a spinner.
            // Cursor first: the entries assignment then snapshots a consistent pair.
            entriesNextCursor = snapshot.cursor
            entries = snapshot.entries
            entriesPaginationTriggeredForEntryId = nil
            await refreshAggregateFeedInBackground(kind: kind, id: id)
            return
        }
        let context = beginReaderRequest()
        if cursor == nil {
            entriesNextCursor = nil
            entriesPaginationTriggeredForEntryId = nil
            isLoadingEntries = true
        } else {
            isLoadingMoreEntries = true
        }
        defer {
            if isCurrentReaderRequest(context) {
                if cursor == nil { isLoadingEntries = false }
                else { isLoadingMoreEntries = false }
            }
        }
        do {
            let page = try await gateway.fetchAggregateAppViewFeed(
                kind: kind,
                id: id,
                filter: readerFilter,
                cursor: cursor,
                limit: Self.aggregateFeedPageSize
            )
            guard ownsReaderRequest(context) else { return }
            applyAuthoritativeReadState(from: page.entries)
            entries = cursor == nil
                ? page.entries
                : mergeEntryPages(existing: entries, newPage: page.entries)
            entriesNextCursor = page.cursor
            if readerFilter == .all {
                persistAggregateEntriesByPublication(page.entries)
            }
        } catch {
            guard ownsReaderRequest(context) else { return }
            markAppViewUnavailableIfNeeded(error)
            if entries.isEmpty, !ATProtoOAuthService.isUserCancellation(error) {
                errorMessage = error.localizedDescription
            }
        }
    }

    func loadMoreSelectedFeedIfNeeded(triggeredByEntryId entryId: String) async {
        guard entriesPaginationTriggeredForEntryId != entryId else { return }
        entriesPaginationTriggeredForEntryId = entryId
        guard let cursor = entriesNextCursor,
              !isLoadingEntries,
              !isLoadingMoreEntries
        else { return }
        switch feedSelection {
        case .topLevel(.subscribed):
            await loadAggregateFeed(kind: "subscribed", cursor: cursor)
        case .topLevel(.following):
            await loadAggregateFeed(kind: "following", cursor: cursor)
        case .folder(let rkey):
            await loadAggregateFeed(kind: "folder", id: rkey, cursor: cursor)
        case .standardList(let uri):
            await loadAggregateFeed(kind: "list", id: uri, cursor: cursor)
        default:
            entriesPaginationTriggeredForEntryId = nil
        }
    }

    func loadPrimaryTabPreferences() {
        let availableFeeds = visiblePrimaryTabFeedChoices
        guard let viewerDID else {
            primaryTabFeeds = NewsPrimaryFeed.defaultFeeds.filter(availableFeeds.contains)
            return
        }
        let feeds = NewsPrimaryFeedStorage.configuredFeeds(viewerDID: viewerDID)
            .filter(availableFeeds.contains)
        primaryTabFeeds = feeds
    }

    var visiblePrimaryTabFeedChoices: [NewsPrimaryFeed] {
        NewsPrimaryFeed.allCases.filter { feed in
            switch feed {
            case .subscribed:
                visibleReaderListSources.contains(.subscribed)
            case .following:
                visibleReaderListSources.contains(.following)
            }
        }
    }

    func setPrimaryTabFeedEnabled(_ enabled: Bool, feed: NewsPrimaryFeed) {
        // Availability affects displayed slots, not the user's persisted selection.
        var feeds = viewerDID.map(NewsPrimaryFeedStorage.configuredFeeds)
            ?? NewsPrimaryFeed.defaultFeeds
        if enabled {
            if !feeds.contains(feed), visiblePrimaryTabFeedChoices.contains(feed), feeds.count < 4 {
                feeds.append(feed)
            }
        } else {
            feeds.removeAll { $0 == feed }
        }
        primaryTabFeeds = feeds.filter(visiblePrimaryTabFeedChoices.contains)
        if let viewerDID {
            NewsPrimaryFeedStorage.saveConfiguredFeeds(feeds, viewerDID: viewerDID)
        }
    }

    func setSocialVisible(_ visible: Bool) async {
        await setDiscoveryFeedVisible(visible, keyPath: \.showSocial)
    }

    func setPodcastsVisible(_ visible: Bool) async {
        await setDiscoveryFeedVisible(visible, keyPath: \.showPodcasts)
    }

    func setFeedDisplayOption(_ option: FeedDisplayOption, for source: ReaderListSource) async {
        var visibleFeeds = feedPreferences.visibleFeeds
        var feedsWithUnreadCounts = feedPreferences.feedsWithUnreadCounts

        switch option {
        case .showFeedAndCount:
            if !visibleFeeds.contains(source) {
                visibleFeeds.append(source)
            }
            if !feedsWithUnreadCounts.contains(source) {
                feedsWithUnreadCounts.append(source)
            }
        case .showFeedOnly:
            if !visibleFeeds.contains(source) {
                visibleFeeds.append(source)
            }
            feedsWithUnreadCounts.removeAll { $0 == source }
        case .hideFeed:
            visibleFeeds.removeAll { $0 == source }
            feedsWithUnreadCounts.removeAll { $0 == source }
            if source == .subscribed {
                setPrimaryTabFeedEnabled(false, feed: .subscribed)
            } else if source == .following {
                setPrimaryTabFeedEnabled(false, feed: .following)
            }
        }

        feedPreferences = ReaderFeedPreferences(
            visibleFeeds: visibleFeeds,
            feedsWithUnreadCounts: feedsWithUnreadCounts,
            showSocial: feedPreferences.showSocial,
            showPodcasts: feedPreferences.showPodcasts,
            articleOpenMode: feedPreferences.articleOpenMode
        )
        if let viewerDID {
            ReaderFeedPreferencesStorage.save(feedPreferences, viewerDid: viewerDID)
        }
        if feedSelection == .topLevel(source), option == .hideFeed,
           let replacement = nextVisibleReaderFeed(after: source, among: visibleFeeds) {
            selectReaderListSource(replacement)
        }
        try? await pds.upsertFeedDisplayPreferences(feedPreferences)
    }

    private func setDiscoveryFeedVisible(
        _ visible: Bool,
        keyPath: WritableKeyPath<ReaderFeedPreferences, Bool>
    ) async {
        guard !isSavingDiscoveryFeedVisibility,
              feedPreferences[keyPath: keyPath] != visible else { return }
        let previousValue = feedPreferences[keyPath: keyPath]
        let savingViewerDID = viewerDID
        isSavingDiscoveryFeedVisibility = true
        discoveryFeedSaveError = nil
        defer { isSavingDiscoveryFeedVisibility = false }
        feedPreferences[keyPath: keyPath] = visible
        if let viewerDID {
            ReaderFeedPreferencesStorage.save(feedPreferences, viewerDid: viewerDID)
        }
        do {
            try await pds.upsertFeedDisplayPreferences(feedPreferences)
        } catch {
            guard viewerDID == savingViewerDID else { return }
            feedPreferences[keyPath: keyPath] = previousValue
            if let viewerDID {
                ReaderFeedPreferencesStorage.save(feedPreferences, viewerDid: viewerDID)
            }
            discoveryFeedSaveError = "Couldn't save feed visibility. Your previous setting was restored. \(error.localizedDescription)"
            return
        }
        guard viewerDID == savingViewerDID else { return }
        // The PDS write is already committed; a failed cache refresh must not undo it.
        await refreshGatewayPreferencesSnapshot(forceRefetch: true)
    }

    func setFeedVisible(_ source: ReaderListSource, visible: Bool) async {
        var next = feedPreferences.visibleFeeds
        if visible {
            if !next.contains(source) { next.append(source) }
        } else {
            guard next.count > 1 else { return }
            next.removeAll { $0 == source }
        }
        feedPreferences = ReaderFeedPreferences(
            visibleFeeds: next,
            feedsWithUnreadCounts: visible
                ? feedPreferences.feedsWithUnreadCounts
                : feedPreferences.feedsWithUnreadCounts.filter { $0 != source },
            showSocial: feedPreferences.showSocial,
            showPodcasts: feedPreferences.showPodcasts,
            articleOpenMode: feedPreferences.articleOpenMode
        )
        if let viewerDID {
            ReaderFeedPreferencesStorage.save(feedPreferences, viewerDid: viewerDID)
        }
        if feedSelection == .topLevel(source), !visible,
           let replacement = nextVisibleReaderFeed(after: source, among: next) {
            selectReaderListSource(replacement)
        }
        try? await pds.upsertFeedDisplayPreferences(feedPreferences)
    }

    func setFeedUnreadCountVisible(_ source: ReaderListSource, visible: Bool) async {
        guard feedPreferences.visibleFeeds.contains(source) else { return }
        let feedsWithUnreadCounts = visible
            ? ReaderListSource.preferenceCases.filter {
                $0 == source || feedPreferences.feedsWithUnreadCounts.contains($0)
            }
            : feedPreferences.feedsWithUnreadCounts.filter { $0 != source }
        feedPreferences = ReaderFeedPreferences(
            visibleFeeds: feedPreferences.visibleFeeds,
            feedsWithUnreadCounts: feedsWithUnreadCounts,
            showSocial: feedPreferences.showSocial,
            showPodcasts: feedPreferences.showPodcasts,
            articleOpenMode: feedPreferences.articleOpenMode
        )
        if let viewerDID {
            ReaderFeedPreferencesStorage.save(feedPreferences, viewerDid: viewerDID)
        }
        try? await pds.upsertFeedDisplayPreferences(feedPreferences)
    }

    func setArticleOpenMode(_ mode: ArticleOpenMode) async {
        guard feedPreferences.articleOpenMode != mode else { return }
        feedPreferences.articleOpenMode = mode
        if let viewerDID {
            ReaderFeedPreferencesStorage.save(feedPreferences, viewerDid: viewerDID)
        }
        try? await pds.upsertArticleOpenMode(mode)
    }

    private func nextVisibleReaderFeed(
        after source: ReaderListSource,
        among visible: [ReaderListSource]
    ) -> ReaderListSource? {
        guard let start = ReaderListSource.preferenceCases.firstIndex(of: source) else {
            return visible.first
        }
        for offset in 1 ... ReaderListSource.preferenceCases.count {
            let candidate = ReaderListSource.preferenceCases[
                (start + offset) % ReaderListSource.preferenceCases.count
            ]
            if visible.contains(candidate) { return candidate }
        }
        return visible.first
    }

    func refreshAll() async {
        if PDSReadStateSyncService.isEnabled, let viewer = viewerDID {
            Task { [weak self] in
                guard let self, self.viewerDID == viewer else { return }
                try? await self.readStateSync.refreshStatus(viewer: viewer)
                guard self.viewerDID == viewer else { return }
                await self.readStateSync.flush()
            }
        }
        await refreshSidebarProjection()
        await refreshActiveReaderContentIfNeeded()
    }

    /// Bootstrap stream + sidebar snapshot only (pull-to-refresh on Publications pane).
    func refreshSidebarProjection() async {
        guard let viewerDID else { return }
        if let cachedFeedPreferences = ReaderFeedPreferencesStorage.load(viewerDid: viewerDID) {
            feedPreferences = cachedFeedPreferences
            if case let .topLevel(source) = feedSelection,
               !feedPreferences.visibleFeeds.contains(source),
               let replacement = feedPreferences.visibleFeeds.first {
                applyReaderListSource(replacement, persist: true)
            }
        }
        sidebarRefreshRevision += 1
        let refreshRevision = sidebarRefreshRevision
        if restoredFeedViewerDID != viewerDID {
            restoredFeedViewerDID = viewerDID
            let restoresLastFeed = NewsStartupDestination.preference(viewerDID: viewerDID)
                .restoresReaderSelection(remembered: NewsStartupDestination.remembered(viewerDID: viewerDID))
            pendingRestoredFeedSelection = restoresLastFeed
                ? FeedSelectionStorage.load(viewerDid: viewerDID) : nil
            pendingRestorationRevision = readerNavigationRevision
        }
        defer {
            if sidebarRefreshRevision == refreshRevision {
                isLoading = false
                sidebarFetching = false
                folderPublicationsLoading = false
            }
        }
        loadSidebarExpandedKeys(for: viewerDID)
        isLoading = true
        sidebarFetching = true
        folderPublicationsLoading = !hasSidebarSnapshot
        bootstrapSawSidebarSection = false
        rebuildSidebarTreeViewModel()

        restoreCachedSidebarSnapshot(viewerDid: viewerDID)
        restoreLastSelectedPublicationEntriesIfCached()
        if hasSidebarSnapshot, let launchStartedAt {
            logBootstrapPhase("cachedContentReady", startedAt: launchStartedAt)
        }

        do {
            try await refreshPublicationSidebarFromBootstrapStream(viewerDID: viewerDID)
            guard sidebarRefreshRevision == refreshRevision, self.viewerDID == viewerDID else { return }
            await restorePersistedFeedSelectionIfPossible()
            bootstrapCompletedAt = Date()
            persistSidebarSnapshot(viewerDid: viewerDID)
            Task(priority: .utility) { [weak self] in
                await self?.refreshGatewayPreferencesSnapshot()
            }
            Task(priority: .utility) { [weak self] in
                try? await Task.sleep(for: .seconds(SidebarFetchScheduler.prefetchDelaySeconds))
                await self?.prefetchSidebarPublicationsLimited()
            }
            startProactiveFeedRefreshLoop()
        } catch {
            if !hasSidebarSnapshot, !ATProtoOAuthService.isUserCancellation(error) {
                errorMessage = "Could not load publications from the server. \(error.localizedDescription)"
            }
        }
    }

    /// Hydrate viewer profile and saved links after sidebar projection refresh.
    func refreshActiveReaderContentIfNeeded() async {
        guard let viewerDID else { return }
        await hydrateViewerStateAfterBootstrap(viewerDID: viewerDID)
    }

    private func refreshPublicationSidebarFromBootstrapStream(viewerDID: String) async throws {
        bootstrapSelectionNavigationRevision = readerNavigationRevision
        bootstrapCoordinator.reset()
        bootstrapSawSidebarSection = false
        let streamStarted = Date()
        let refreshRevision = sidebarRefreshRevision

        try await gateway.consumeBootstrapStream { [weak self] event in
            await MainActor.run {
                guard let self, self.sidebarRefreshRevision == refreshRevision,
                      self.viewerDID == viewerDID else { return }
                self.applyBootstrapStreamEvent(event, streamStarted: streamStarted)
            }
        }

        guard sidebarRefreshRevision == refreshRevision, self.viewerDID == viewerDID else { return }
        await applyPendingStreamedBootstrapSelectionIfNeeded()
        logBootstrapPhase("streamReady", startedAt: streamStarted)
    }

    private func hydrateViewerStateAfterBootstrap(viewerDID: String) async {
        async let profileTask = publicationsService.fetchActorProfile(actor: viewerDID)

        await refreshSavedLinks(force: false)
        viewerProfile = try? await profileTask
    }

    private func logBootstrapPhase(_ phase: String, startedAt: Date) {
        #if DEBUG
        let ms = Int(Date().timeIntervalSince(startedAt) * 1000)
        print("[bootstrap-perf] \(phase) +\(ms)ms")
        #endif
    }

    func applyBootstrapStreamEvent(_ event: BootstrapStreamEventDTO, streamStarted: Date = Date()) {
        switch event.kind {
        case .sidebarPriority:
            guard let projection = event.sidebarPriority else { return }
            applyGatewaySidebarProjection(projection)
            hasSidebarSnapshot = true
            folderPublicationsLoading = true
            sidebarFetching = false
            logBootstrapPhase("sidebarPriority", startedAt: streamStarted)
            bootstrapCoordinator.schedulePendingSelection { [weak self] in
                await self?.applyPendingStreamedBootstrapSelectionIfNeeded()
            }
        case .unreadCounts:
            guard let payload = event.unreadCounts else { return }
            bootstrapCoordinator.countedPublicationIDs = payload.replacePublicationIds.map { Set($0).union(payload.counts.keys) }
            applyStreamUnreadCounts(
                payload.counts,
                replacePublicationIds: payload.replacePublicationIds,
                generation: payload.generation,
                accuracy: payload.accuracy,
                countedAt: payload.countedAt
            )
            logBootstrapPhase("unreadCounts", startedAt: streamStarted)
        case .sidebarSection:
            guard let payload = event.sidebarSection else { return }
            bootstrapSawSidebarSection = true
            mergeSidebarSection(payload)
            folderPublicationsLoading = false
            logBootstrapPhase("sidebarSection", startedAt: streamStarted)
            bootstrapCoordinator.schedulePendingSelection { [weak self] in
                await self?.applyPendingStreamedBootstrapSelectionIfNeeded()
            }
        case .selectedPublication:
            bootstrapCoordinator.pendingStreamSelectedPublicationId =
                event.selectedPublication?.publicationId
            bootstrapCoordinator.schedulePendingSelection { [weak self] in
                await self?.applyPendingStreamedBootstrapSelectionIfNeeded()
            }
        case .entriesPage:
            bootstrapCoordinator.pendingStreamedEntriesPage = event.entriesPage
            logBootstrapPhase("entriesPage", startedAt: streamStarted)
            isLoading = false
            bootstrapCoordinator.schedulePendingSelection { [weak self] in
                await self?.applyPendingStreamedBootstrapSelectionIfNeeded()
            }
        case .sidebarFolders:
            guard let payload = event.sidebarFolders else { return }
            guard !bootstrapSawSidebarSection else {
                folderPublicationsLoading = false
                logBootstrapPhase("sidebarFoldersSkipped", startedAt: streamStarted)
                return
            }
            mergeFolderPublications(from: PublicationSidebarResponseDTO(
                viewerDid: viewerDID ?? "",
                folders: nil,
                publicationPrefs: nil,
                folderSections: payload.folderSections,
                allPublicationRows: payload.allPublicationRows,
                myPublications: [],
                subscribedUnfoldered: [],
                followingTabPublications: [],
                enrollAuthorDids: [],
                refreshedAt: DateFormatters.string(from: Date()),
                unreadCountsByPublicationId: nil
            ))
            folderPublicationsLoading = false
            logBootstrapPhase("sidebarFolders", startedAt: streamStarted)
            bootstrapCoordinator.schedulePendingSelection { [weak self] in
                await self?.applyPendingStreamedBootstrapSelectionIfNeeded()
            }
        case .lists:
            guard let page = event.lists else { return }
            standardReaderLists.apply(page)
        case .warning, .error:
            break
        case .done:
            isLoading = false
            sidebarFetching = false
            folderPublicationsLoading = false
            bootstrapCompletedAt = Date()
            rebuildSidebarTreeViewModel()
            logBootstrapPhase("done", startedAt: streamStarted)
            bootstrapCoordinator.fetchMissingUnreadCounts(publicationIDs: sidebarPublicationIds()) { [weak self] ids in
                await self?.refreshSidebarUnreadCounts(publicationIds: ids, force: true)
            }
            scheduleBootstrapFeedRefresh()
            bootstrapCoordinator.schedulePendingSelection { [weak self] in
                await self?.applyPendingStreamedBootstrapSelectionIfNeeded()
            }
        }
    }

    func applyPendingStreamedBootstrapSelectionIfNeeded() async {
        guard let publicationId = bootstrapCoordinator.pendingStreamSelectedPublicationId else { return }
        guard bootstrapSelectionNavigationRevision == readerNavigationRevision else {
            bootstrapCoordinator.pendingStreamedEntriesPage = nil
            bootstrapCoordinator.pendingStreamSelectedPublicationId = nil
            return
        }
        guard case let .publication(selectedId) = feedSelection,
              PublicationUnreadCountLookup.publicationIdsMatch(selectedId, publicationId)
        else {
            bootstrapCoordinator.pendingStreamedEntriesPage = nil
            bootstrapCoordinator.pendingStreamSelectedPublicationId = nil
            return
        }
        guard let publication = publicationMatchingId(publicationId) else { return }

        let matchesCurrentSelection = selectedPublication.map {
            PublicationUnreadCountLookup.publicationIdsMatch($0.publicationId, publicationId)
        } ?? false

        if let page = bootstrapCoordinator.pendingStreamedEntriesPage,
           PublicationUnreadCountLookup.publicationIdsMatch(page.publicationId, publicationId) {
            guard !matchesCurrentSelection || entries.isEmpty else {
                bootstrapCoordinator.pendingStreamedEntriesPage = nil
                bootstrapCoordinator.pendingStreamSelectedPublicationId = nil
                return
            }
            applyStreamedPublicationSelection(publication: publication, entries: page.entries, cursor: page.cursor)
            bootstrapCoordinator.pendingStreamedEntriesPage = nil
            bootstrapCoordinator.pendingStreamSelectedPublicationId = nil
            if page.entries.isEmpty {
                scheduleBootstrapFeedRefresh()
            }
            return
        }

        // A later entriesPage may hydrate this explicit scope; sidebar events never navigate.
    }

    func publication(forId publicationId: String) -> DiscoveredPublication? {
        publicationMatchingId(publicationId)
    }

    func resolvedSavedLinkPublicationChip(for save: MergedLatrSave) -> SavedLinkPublicationChipModel? {
        SavedLinkPublicationResolver.resolve(
            for: save,
            sidebarPublications: allPublicationRows,
            publicationScopes: sidebarScopesByPublicationId
        )
    }

    private func publicationMatchingId(_ publicationId: String) -> DiscoveredPublication? {
        let normalizedId = normalizeATRepoParam(publicationId)
        if let publication = publicationByNormalizedId[normalizedId] {
            return publication
        }

        // Keep a fallback for selections restored before the sidebar cache is rebuilt.
        var seen = Set<String>()
        let candidates = gatewayAllPublicationRows
            + myPublications
            + subscribedUnfolderedPublications
            + subscribedPublications
            + followingTabPublications
        for publication in candidates where seen.insert(publication.publicationId).inserted {
            if PublicationUnreadCountLookup.publicationIdsMatch(publication.publicationId, publicationId) {
                return publication
            }
        }
        return nil
    }

    private func rebuildPublicationLookup() {
        var lookup: [String: DiscoveredPublication] = [:]
        let candidates = gatewayAllPublicationRows
            + myPublications
            + subscribedUnfolderedPublications
            + subscribedPublications
            + followingTabPublications
        lookup.reserveCapacity(candidates.count)
        for publication in candidates {
            lookup[normalizeATRepoParam(publication.publicationId), default: publication] = publication
        }
        publicationByNormalizedId = lookup
    }

    private func applyStreamedPublicationSelection(
        publication: DiscoveredPublication,
        entries: [EntryListItem],
        cursor: String?
    ) {
        invalidateReaderRequests()
        selectedPublication = publication
        selectedSidebar = .publication(publication.publicationId)
        self.entries = entries
        entriesNextCursor = cursor
        persistPublicationEntries(publication.publicationId, entries: entries)
        Task {
            await prefetchThumbnailImages(for: entries)
        }
    }

    private func mergeFolderPublications(from projection: PublicationSidebarResponseDTO) {
        for (publicationId, scope) in projection.scopesByPublicationId() {
            sidebarScopesByPublicationId[publicationId] = scope
        }

        let folderRows = projection.allPublicationRows.map { $0.toDiscoveredPublication() }
        var seen = Set(gatewayAllPublicationRows.map(\.publicationId))
        var mergedRows = gatewayAllPublicationRows
        for row in folderRows where seen.insert(row.publicationId).inserted {
            mergedRows.append(row)
        }
        gatewayAllPublicationRows = mergedRows

        if let grouped = PublicationProjectionMapping.folderMap(from: projection.folderSections) {
            for (folderRkey, publications) in grouped {
                gatewayFolderMap[folderRkey] = publications
            }
            cachedFolderSections = projection.folderSections
            cachedFolderRows = projection.allPublicationRows
        }

        prefetchPriorityPublicationAvatars(folderRows)
        refreshSidebarUnreadSumCaches()
    }

    private func mergeSidebarSection(_ payload: BootstrapSidebarSectionPayloadDTO) {
        if let generation = payload.sectionGeneration,
           let current = sidebarSectionGenerations[payload.sectionKey],
           generation < current
        {
            return
        }
        if let generation = payload.sectionGeneration {
            sidebarSectionGenerations[payload.sectionKey] = generation
        }

        guard let folderRkey = payload.folderRkey,
              let folderUri = payload.folderUri
        else { return }

        let replacePublicationIds = payload.replacePublicationIds ?? payload.publications.map(\.publicationId)
        let sectionRows = payload.publications.map { row in
            guard let counts = payload.unreadCounts else { return row }
            let count = PublicationUnreadCountLookup.lookup(in: counts, publicationId: row.publicationId)
            return row.withUnreadCount(max(0, count))
        }

        for row in sectionRows {
            sidebarScopesByPublicationId[row.publicationId] = row.appViewScope
        }

        let discoveredRows = sectionRows.map { $0.toDiscoveredPublication() }
        gatewayAllPublicationRows = upsertingDiscoveredPublications(
            into: gatewayAllPublicationRows,
            rows: discoveredRows
        )
        gatewayFolderMap[folderRkey] = discoveredRows

        let section = PublicationFolderSectionDTO(
            folderRkey: folderRkey,
            folderUri: folderUri,
            publications: sectionRows
        )
        cachedFolderSections = replacingFolderSection(
            in: cachedFolderSections ?? [],
            with: section
        )
        cachedFolderRows = upsertingSidebarRows(
            into: cachedFolderRows ?? [],
            rows: sectionRows
        )

        if let counts = payload.unreadCounts {
            applySectionUnreadCounts(counts, publicationIds: replacePublicationIds)
        } else {
            refreshSidebarUnreadSumCaches()
        }

        prefetchPriorityPublicationAvatars(discoveredRows)
    }

    private func applySectionUnreadCounts(_ counts: [String: Int], publicationIds: [String]) {
        guard !(readStateSync.isPDSAuthoritative && readStateSync.pendingCount > 0) else { return }

        var map = unreadCountsByPublicationId
        for publicationId in publicationIds {
            let count = PublicationUnreadCountLookup.lookup(in: counts, publicationId: publicationId)
            PublicationUnreadCountLookup.store(max(0, count), for: publicationId, in: &map)
        }
        unreadCountsByPublicationId = map
        sidebarUnread.unreadCountsByPublicationId = map
        if let projection = cachedPriorityProjection {
            cachedPriorityProjection = PublicationProjectionMapping.applyingUnreadCounts(
                to: projection,
                counts: counts,
                replacePublicationIds: publicationIds
            )
            sidebarUnread.cachedPriorityProjection = cachedPriorityProjection
        }
        refreshSidebarUnreadSumCaches()
    }

    private func replacingFolderSection(
        in sections: [PublicationFolderSectionDTO],
        with section: PublicationFolderSectionDTO
    ) -> [PublicationFolderSectionDTO] {
        var next = sections
        if let index = next.firstIndex(where: {
            $0.folderRkey == section.folderRkey || $0.folderUri == section.folderUri
        }) {
            next[index] = section
        } else {
            next.append(section)
        }
        return next
    }

    private func upsertingDiscoveredPublications(
        into existing: [DiscoveredPublication],
        rows: [DiscoveredPublication]
    ) -> [DiscoveredPublication] {
        var next = existing
        for row in rows {
            if let index = next.firstIndex(where: {
                PublicationUnreadCountLookup.publicationIdsMatch($0.publicationId, row.publicationId)
            }) {
                next[index] = row
            } else {
                next.append(row)
            }
        }
        return next
    }

    private func upsertingSidebarRows(
        into existing: [SidebarPublicationRowDTO],
        rows: [SidebarPublicationRowDTO]
    ) -> [SidebarPublicationRowDTO] {
        var next = existing
        for row in rows {
            if let index = next.firstIndex(where: {
                PublicationUnreadCountLookup.publicationIdsMatch($0.publicationId, row.publicationId)
            }) {
                next[index] = row
            } else {
                next.append(row)
            }
        }
        return next
    }

    private func applyGatewaySidebarProjection(_ projection: PublicationSidebarResponseDTO) {
        standardReaderLists.applySkyreader(projection.skyreaderLists ?? [], viewer: projection.viewerDid)
        cachedPriorityProjection = projection
        sidebarUnread.cachedPriorityProjection = projection
        sidebarScopesByPublicationId = projection.scopesByPublicationId()
        unreadCountsByPublicationId = PublicationProjectionMapping.unreadCountsMap(from: projection)
        sidebarUnread.unreadCountsByPublicationId = unreadCountsByPublicationId

        gatewayAllPublicationRows = projection.allPublicationRows.map { $0.toDiscoveredPublication() }
        gatewayMyPublications = projection.myPublications.map { $0.toDiscoveredPublication() }
        gatewaySubscribedUnfoldered = projection.subscribedUnfoldered.map { $0.toDiscoveredPublication() }
        gatewayFollowingTab = projection.followingTabPublications.map { $0.toDiscoveredPublication() }

        folders = PublicationProjectionMapping.folders(from: projection.folders)
        publicationPrefs = PublicationProjectionMapping.publicationPrefsMap(
            from: projection.publicationPrefs ?? []
        )

        if let grouped = PublicationProjectionMapping.folderMap(from: projection.folderSections) {
            gatewayFolderMap = grouped
            cachedFolderSections = projection.folderSections
            cachedFolderRows = projection.allPublicationRows
        } else {
            gatewayFolderMap = PublicationProjectionMapping.folderMap(
                allRows: gatewayAllPublicationRows,
                myPublications: gatewayMyPublications,
                followingTab: gatewayFollowingTab,
                publicationPrefs: publicationPrefs
            )
        }

        prefetchPriorityPublicationAvatars(gatewayAllPublicationRows)
        refreshSidebarUnreadSumCaches()
    }

    private func restoreCachedSidebarSnapshot(viewerDid: String) {
        guard let coordinator = readerCacheCoordinator,
              let body = coordinator.gatewayCachedBody(for: SidebarProjectionSnapshot.cacheKey(viewerDid: viewerDid)),
              let snapshot = try? JSONDecoder().decode(SidebarProjectionSnapshot.self, from: body),
              SidebarProjectionSnapshot.shouldPersist(snapshot.priority)
        else { return }

        applyGatewaySidebarProjection(snapshot.priority)
        if let payload = SidebarProjectionSnapshotBuilder.folderPayload(
            folderSections: snapshot.folderSections,
            allPublicationRows: snapshot.folderAllPublicationRows ?? []
        ) {
            mergeFolderPublications(from: PublicationSidebarResponseDTO(
                viewerDid: viewerDid,
                folders: nil,
                publicationPrefs: nil,
                folderSections: payload.sections,
                allPublicationRows: payload.rows,
                myPublications: [],
                subscribedUnfoldered: [],
                followingTabPublications: [],
                enrollAuthorDids: [],
                refreshedAt: snapshot.priority.refreshedAt,
                unreadCountsByPublicationId: nil
            ))
        }
        hasSidebarSnapshot = true
    }

    private func persistSidebarSnapshot(viewerDid: String) {
        guard let priority = cachedPriorityProjection,
              SidebarProjectionSnapshot.shouldPersist(priority),
              let coordinator = readerCacheCoordinator
        else { return }

        let snapshot = SidebarProjectionSnapshot(
            priority: priority,
            folderSections: cachedFolderSections,
            folderAllPublicationRows: cachedFolderRows
        )
        guard let data = try? JSONEncoder().encode(snapshot) else { return }
        try? coordinator.upsertGatewayResponse(
            cacheKey: SidebarProjectionSnapshot.cacheKey(viewerDid: viewerDid),
            etag: nil,
            body: data
        )
    }

    private func captureSidebarLayoutRollback() -> SidebarLayoutRollback {
        SidebarLayoutRollback(
            folders: folders,
            folderMap: gatewayFolderMap,
            subscribedUnfoldered: gatewaySubscribedUnfoldered,
            publicationPrefs: publicationPrefs
        )
    }

    private func restoreSidebarLayoutRollback(_ rollback: SidebarLayoutRollback) {
        folders = rollback.folders
        gatewayFolderMap = rollback.folderMap
        gatewaySubscribedUnfoldered = rollback.subscribedUnfoldered
        publicationPrefs = rollback.publicationPrefs
    }

    private func gatewaySubscribedPublicationsList() -> [DiscoveredPublication] {
        var merged = gatewayMyPublications + gatewaySubscribedUnfoldered
        var ids = Set(merged.map(\.publicationId))
        for foldered in gatewayFolderMap.values.flatMap({ $0 }) where ids.insert(foldered.publicationId).inserted {
            merged.append(foldered)
        }
        return merged
    }

    private func refreshSidebarUnreadCounts(publicationIds: [String]? = nil, force: Bool = false) async {
        guard useAppViewEntryTimelines else { return }
        if !force, SidebarFetchScheduler.shouldSkipUnreadRefresh(since: bootstrapCompletedAt) {
            return
        }
        let ids = publicationIds ?? sidebarPublicationIds()
        guard let requestViewer = viewerDID else { return }
        let revision = sidebarRefreshRevision
        for batch in SidebarUnreadController.requestBatches(for: ids) {
            guard !Task.isCancelled, viewerDID == requestViewer, sidebarRefreshRevision == revision else { return }
            do {
                let snapshot = try await gateway.fetchAppViewUnreadCounts(publicationIds: batch)
                guard !Task.isCancelled, viewerDID == requestViewer, sidebarRefreshRevision == revision else { return }
                if let counts = snapshot.counts {
                    applyFetchedUnreadCounts(counts, publicationIds: batch, generation: snapshot.generation,
                                             accuracy: snapshot.accuracy, countedAt: snapshot.countedAt)
                }
            } catch {
                markAppViewUnavailableIfNeeded(error)
            }
        }
    }

    private func refreshGatewayPreferencesSnapshot(forceRefetch: Bool = false) async {
        guard let coordinator = readerCacheCoordinator else { return }
        let refreshingViewerDID = viewerDID
        if forceRefetch {
            try? coordinator.removeGatewayCachedResponse(for: Self.preferencesSyncCacheKey)
        }
        do {
            let storedETag = forceRefetch ? nil : coordinator.gatewayETag(for: Self.preferencesSyncCacheKey)
            let response = try await gateway.fetchSyncPreferences(
                ifNoneMatch: storedETag,
                forceRefresh: forceRefetch
            )
            guard viewerDID == refreshingViewerDID else { return }

            if response.statusCode == 304, let body = coordinator.gatewayCachedBody(for: Self.preferencesSyncCacheKey) {
                applyPreferencesGatewayBody(body)
                return
            }

            guard (200 ..< 300).contains(response.statusCode) else { return }

            try coordinator.upsertGatewayResponse(
                cacheKey: Self.preferencesSyncCacheKey,
                etag: response.etagHeader,
                body: response.body
            )
            applyPreferencesGatewayBody(response.body)
        } catch {
            // Non-fatal when the gateway preferences snapshot is unavailable.
        }
    }

    private func applyPreferencesGatewayBody(_ data: Data) {
        guard let envelope = try? JSONDecoder().decode(SyncPreferencesEnvelope.self, from: data) else {
            preferencesFromGateway = nil
            return
        }
        if let space = envelope.space {
            guard let viewerDID,
                  space == "at:space/\(viewerDID)/app.thesocialwire.personal/self",
                  envelope.uri == "\(space)/\(viewerDID)/app.thesocialwire.preferences/self" else { return }
        }
        personalSpaceCleanupPending = envelope.cleanupPending ?? false
        preferencesFromGateway = envelope.record
        if let appearance = envelope.record?.appleAppearance {
            AppleAppearancePreferences(values: appearance).apply()
        } else {
            Task { await synchronizeAppleAppearance(onlyIfAbsent: true) }
        }
        feedPreferences = ReaderFeedPreferences(record: envelope.record)
        if let viewerDID {
            ReaderFeedPreferencesStorage.save(feedPreferences, viewerDid: viewerDID)
        }
        if isSembleReadLaterEnabled {
            Task { await refreshSembleCollection() }
        }
    }

    private func prefetchSidebarPublicationsLimited() async {
        let selectedId = selectedPublication?.publicationId
            ?? UserDefaults.standard.string(forKey: Self.lastSelectedPublicationKey)

        var targets: [DiscoveredPublication] = []
        if let selectedId, let selected = publicationMatchingId(selectedId) {
            targets.append(selected)
        }
        if targets.count < 2,
           let next = gatewayAllPublicationRows.first(where: { $0.publicationId != selectedId })
        {
            targets.append(next)
        }
        guard !targets.isEmpty else { return }

        await withTaskGroup(of: Void.self) { group in
            for publication in targets {
                group.addTask {
                    try? await self.cacheOnlyLoadEntries(publication: publication)
                }
            }
        }
    }

    private func prefetchSidebarPublications() async {
        let publications = gatewayAllPublicationRows
        guard !publications.isEmpty else { return }

        let selectedId = selectedPublication?.publicationId
            ?? UserDefaults.standard.string(forKey: Self.lastSelectedPublicationKey)
        var ordered = publications
        if let selectedId,
           let index = ordered.firstIndex(where: { $0.publicationId == selectedId })
        {
            let selected = ordered.remove(at: index)
            ordered.insert(selected, at: 0)
        }

        await withTaskGroup(of: Void.self) { group in
            var iterator = ordered.makeIterator()
            for _ in 0 ..< min(2, ordered.count) {
                guard let publication = iterator.next() else { break }
                group.addTask {
                    try? await self.cacheOnlyLoadEntries(publication: publication)
                }
            }
            for await _ in group {
                guard let publication = iterator.next() else { continue }
                group.addTask {
                    try? await self.cacheOnlyLoadEntries(publication: publication)
                }
            }
        }
    }

    private static let aggregateFeedPageSize = 24
    private static let entryPrefetchMaxEntries = 20
    private static let thumbnailPrefetchCount = 8
    private static let publicationAvatarPrefetchLimit = 12
    private static let feedPostBootstrapRefreshDelay: Duration = .seconds(1)
    private static let feedProactiveRefreshInterval: Duration = .seconds(45)
    private static let inactiveFeedWarmInterval: TimeInterval = 3 * 60
    private var proactiveFeedRefreshTask: Task<Void, Never>?
    private var prefetchedPublicationAvatarURLs: Set<URL> = []

    private func refreshPublicationIndex(for publication: DiscoveredPublication) async {
        guard useAppViewEntryTimelines else { return }
        guard let scope = sidebarScopesByPublicationId[publication.publicationId] else { return }
        let feedUrls = scope.publicationSiteUrls.filter { !$0.isEmpty }
        if !feedUrls.isEmpty {
            do {
                _ = try await gateway.enrollAuthors(dids: [], feedUrls: feedUrls)
            } catch {
                /* Skyreader subscriptions are PDS records; refresh parsed feed entries */
            }
            return
        }
        let authorDid = scope.authorDid
        guard authorDid.hasPrefix("did:"), !authorDid.hasPrefix("did:web:") else { return }
        do {
            _ = try await gateway.enrollAuthors(dids: [authorDid])
        } catch {
            /* best-effort backfill for posts missing from Jetstream index */
        }
    }

    private func cacheOnlyLoadEntries(publication: DiscoveredPublication) async throws {
        guard let coordinator = readerCacheCoordinator else { return }
        let page = try await fetchEntriesPage(
            for: publication,
            cursor: nil,
            filter: .all,
            maxEntries: Self.entryPrefetchMaxEntries
        )
        try coordinator.upsertPublicationEntries(publicationId: publication.publicationId, entries: page.entries)
        sidebarUnread.bumpCacheRevision()
        refreshSidebarUnreadSumCaches()
        await prefetchThumbnailImages(for: Array(page.entries.prefix(12)))
    }

    private func prefetchPriorityPublicationAvatars(_ publications: [DiscoveredPublication]) {
        let remaining = Self.publicationAvatarPrefetchLimit - prefetchedPublicationAvatarURLs.count
        guard remaining > 0 else { return }

        let urls = publications
            .compactMap(\.displayImageURL)
            .filter { !prefetchedPublicationAvatarURLs.contains($0) }
            .prefix(remaining)
        guard !urls.isEmpty else { return }

        prefetchedPublicationAvatarURLs.formUnion(urls)
        Task(priority: .utility) {
            await ImageCacheService.shared.prefetch(
                urls: Array(urls),
                maxPixelSize: 96,
                concurrency: 3
            )
        }
    }

    private func prefetchThumbnailImages(for entries: [EntryListItem]) async {
        // Warm only the next visible rows. Fallback URLs load on demand if a primary fails.
        let urls = entries.prefix(Self.thumbnailPrefetchCount).compactMap { entry in
            ThumbnailImageURLAttempts.candidates(
                primary: entry.thumbnailUrl,
                fallback: entry.thumbnailFallbackUrl
            ).first
        }
        guard !urls.isEmpty else { return }
        await ImageCacheService.shared.prefetch(urls: urls, maxPixelSize: 168, concurrency: 3)
    }

    private func markAppViewUnavailableIfNeeded(_ error: Error) {
        if case SocialWireError.appViewUnavailable = error {
            appViewRoutesAvailable = false
        }
    }

    private func fetchEntriesPage(
        for publication: DiscoveredPublication,
        cursor: String?,
        filter: ReaderFilter? = nil,
        maxEntries: Int? = nil,
        requestContext: ReaderFeedRequestContext? = nil
    ) async throws -> AppViewEntryListResponse {
        guard useAppViewEntryTimelines else {
            throw SocialWireError.appViewUnavailable
        }
        guard let scope = sidebarScopesByPublicationId[publication.publicationId] else {
            throw SocialWireError.badResponse("Missing AppView scope for publication.")
        }
        let requestViewer = viewerDID
        let page = try await gateway.fetchAppViewEntries(
            scope: scope,
            filter: filter ?? readerFilter,
            cursor: cursor,
            maxEntries: maxEntries
        )
        guard viewerDID == requestViewer else { throw ReadStateSyncFailure.accountChanged }
        if let requestContext, !ownsReaderRequest(requestContext) { throw CancellationError() }
        applyAuthoritativeReadState(from: page.entries)
        return page
    }

    private func applyAuthoritativeReadState(from pageEntries: [EntryListItem]) {
        for entry in pageEntries {
            if let pending = readStateSync.pendingExactOverrides[entry.entryId] {
                if pending == .read { readAtByEntryId[entry.entryId] = readAtByEntryId[entry.entryId] ?? Date.distantPast }
                else { readAtByEntryId.removeValue(forKey: entry.entryId) }
            } else if entry.isRead {
                readAtByEntryId[entry.entryId] = readAtByEntryId[entry.entryId] ?? Date.distantPast
            } else if readStateSync.isPDSAuthoritative {
                readAtByEntryId.removeValue(forKey: entry.entryId)
            }
        }
    }

    private func mergeEntryPages(existing: [EntryListItem], newPage: [EntryListItem]) -> [EntryListItem] {
        guard !newPage.isEmpty else { return existing }
        var seen = Set(existing.map(\.entryId))
        var merged = existing
        merged.reserveCapacity(existing.count + newPage.count)
        for item in newPage where seen.insert(item.entryId).inserted {
            merged.append(item)
        }
        return merged
    }

    /// Prepends fresh first-page posts while keeping paginated tail rows (feed-style refresh).
    private func mergeEntryPagesAtTop(
        existing: [EntryListItem],
        freshFirstPage: [EntryListItem]
    ) -> [EntryListItem] {
        guard !freshFirstPage.isEmpty else { return existing }
        var seen = Set(freshFirstPage.map(\.entryId))
        var merged = freshFirstPage
        merged.reserveCapacity(existing.count + freshFirstPage.count)
        for item in existing where seen.insert(item.entryId).inserted {
            merged.append(item)
        }
        return merged
    }

    /// While the app is active: refresh the visible feed, sidebar unread counts, and the
    /// first page of the top-level feeds the viewer is not looking at.
    func startProactiveFeedRefreshLoop() {
        proactiveFeedRefreshTask?.cancel()
        proactiveFeedRefreshTask = Task(priority: .utility) { @MainActor [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: Self.feedProactiveRefreshInterval)
                guard !Task.isCancelled, let self else { return }
                await self.refreshActivePublicationFeedIfNeeded(skipEnroll: true)
                await self.refreshSidebarUnreadCounts(force: true)
                await self.warmInactiveTopLevelFeeds()
            }
        }
    }

    /// Restarts the loop on return to the foreground once the first bootstrap has finished.
    func resumeProactiveFeedRefreshLoop() {
        guard proactiveFeedRefreshTask == nil, bootstrapCompletedAt != nil, viewerDID != nil else { return }
        startProactiveFeedRefreshLoop()
    }

    private func rememberAggregateFeedSnapshot() {
        guard selectedPublication == nil, Self.aggregateFeedScope(for: feedSelection) != nil else { return }
        aggregateFeedSnapshots.store(entries, cursor: entriesNextCursor, for: feedSelection, filter: readerFilter)
    }

    /// Keeps Subscribed and Following warm so switching to them paints current rows.
    private func warmInactiveTopLevelFeeds() async {
        guard let viewer = viewerDID else { return }
        let filter = readerFilter
        for source in feedPreferences.visibleFeeds {
            let selection = FeedSelection.topLevel(source)
            guard !Task.isCancelled,
                  selection != feedSelection,
                  let scope = Self.aggregateFeedScope(for: selection),
                  aggregateFeedSnapshots.isStale(selection, filter: filter, maxAge: Self.inactiveFeedWarmInterval)
            else { continue }
            guard let page = try? await gateway.fetchAggregateAppViewFeed(
                kind: scope.kind,
                id: scope.id,
                filter: filter,
                cursor: nil,
                limit: Self.aggregateFeedPageSize
            ) else { continue }
            guard viewerDID == viewer, readerFilter == filter, feedSelection != selection else { continue }
            applyAuthoritativeReadState(from: page.entries)
            aggregateFeedSnapshots.store(page.entries, cursor: page.cursor, for: selection, filter: filter)
            if filter == .all {
                persistAggregateEntriesByPublication(page.entries)
            }
        }
    }

    func stopProactiveFeedRefreshLoop() {
        proactiveFeedRefreshTask?.cancel()
        proactiveFeedRefreshTask = nil
    }

    private func scheduleBootstrapFeedRefresh() {
        Task(priority: .utility) {
            try? await Task.sleep(for: Self.feedPostBootstrapRefreshDelay)
            await self.refreshActivePublicationFeedIfNeeded(skipEnroll: false)
        }
    }

    func refreshActivePublicationFeedIfNeeded(skipEnroll: Bool = true) async {
        guard !isLoadingEntries, !isLoadingMoreEntries else { return }
        if let scope = Self.aggregateFeedScope(for: feedSelection) {
            await refreshAggregateFeedInBackground(kind: scope.kind, id: scope.id)
            return
        }
        guard let publication = selectedPublication else { return }
        await refreshPublicationEntriesInBackground(for: publication, skipEnroll: skipEnroll)
    }

    /// AppView aggregate feed parameters for Subscribed, Following, folder, and list selections.
    static func aggregateFeedScope(for selection: FeedSelection) -> (kind: String, id: String?)? {
        switch selection {
        case .topLevel(.subscribed): ("subscribed", nil)
        case .topLevel(.following): ("following", nil)
        case let .folder(id): ("folder", id)
        case let .standardList(id): ("list", id)
        default: nil
        }
    }

    /// Prepends the newest aggregate page without dropping paginated tail rows.
    private func refreshAggregateFeedInBackground(kind: String, id: String?) async {
        let context = beginReaderRequest()
        do {
            let page = try await gateway.fetchAggregateAppViewFeed(
                kind: kind,
                id: id,
                filter: readerFilter,
                cursor: nil,
                limit: Self.aggregateFeedPageSize
            )
            guard ownsReaderRequest(context) else { return }
            applyAuthoritativeReadState(from: page.entries)
            if readerFilter == .unread {
                (entries, entriesNextCursor) = ReaderUnreadPageMerge.merge(
                    existing: entries, existingCursor: entriesNextCursor, fresh: page.entries, freshCursor: page.cursor
                )
            } else {
                entries = mergeEntryPagesAtTop(existing: entries, freshFirstPage: page.entries)
                if entriesNextCursor == nil {
                    entriesNextCursor = page.cursor
                }
                persistAggregateEntriesByPublication(page.entries)
            }
            await prefetchThumbnailImages(for: page.entries)
        } catch {
            guard ownsReaderRequest(context) else { return }
            markAppViewUnavailableIfNeeded(error)
        }
    }

    private func persistPublicationEntries(_ publicationId: String, entries: [EntryListItem]) {
        try? readerCacheCoordinator?.upsertPublicationEntries(
            publicationId: publicationId,
            entries: entries
        )
        sidebarUnread.bumpCacheRevision()
        refreshSidebarUnreadSumCaches()
    }

    private func persistAggregateEntriesByPublication(_ entries: [EntryListItem]) {
        guard let readerCacheCoordinator else { return }
        let grouped = Dictionary(grouping: entries) { $0.publicationId }
        var wroteEntries = false
        for (publicationId, publicationEntries) in grouped {
            guard let publicationId, !publicationId.isEmpty else { continue }
            if (try? readerCacheCoordinator.upsertPublicationEntries(
                publicationId: publicationId,
                entries: publicationEntries
            )) != nil {
                wroteEntries = true
            }
        }
        guard wroteEntries else { return }
        sidebarUnread.bumpCacheRevision()
        refreshSidebarUnreadSumCaches()
    }

    func publications(in folder: RepoRecord<FolderRecord>) -> [DiscoveredPublication] {
        gatewayFolderMap[rkey(from: folder.uri)] ?? []
    }

    /// Synchronously invalidate in-flight entry loads before switching publications.
    func prepareForPublicationSelection() {
        invalidateReaderRequests()
        unreadDeferredEntryId = nil
        selectedEntry = nil
        selectedSavedLink = nil
        entriesNextCursor = nil
    }

    func selectPublication(_ publication: DiscoveredPublication) async {
        UserDefaults.standard.set(
            publication.publicationId,
            forKey: Self.lastSelectedPublicationKey
        )
        let changesScope = feedSelection != .publication(publication.publicationId)
        prepareForPublicationSelection()
        if changesScope { entries = [] }
        selectedPublication = publication
        selectedSidebar = .publication(publication.publicationId)
        if readerListSource != .following { readerListSource = .subscribed }
        feedSelection = .publication(publication.publicationId)
        if let viewerDID {
            FeedSelectionStorage.save(feedSelection, viewerDid: viewerDID)
        }
        await loadEntries(for: publication)
    }

    func refreshPublication(_ publication: DiscoveredPublication) async {
        if selectedPublication?.publicationId == publication.publicationId {
            await loadEntries(for: publication, forceNetworkRefresh: true)
        } else {
            await refreshPublicationIndex(for: publication)
        }
    }

    func loadEntries(for publication: DiscoveredPublication, forceNetworkRefresh: Bool = false) async {
        guard feedSelection == .publication(publication.publicationId),
              selectedPublication?.publicationId == publication.publicationId else { return }
        let context = beginReaderRequest()
        entriesNextCursor = nil
        entriesPaginationTriggeredForEntryId = nil
        var hadCachedEntries = false
        if let coordinator = readerCacheCoordinator,
           let snapshot = try? coordinator.publicationEntries(publication.publicationId),
           !snapshot.isEmpty {
            if entries.isEmpty { entries = snapshot }
            hadCachedEntries = true
        }

        if !hadCachedEntries {
            isLoadingEntries = true
        }
        defer { if isCurrentReaderRequest(context) { isLoadingEntries = false } }

        if hadCachedEntries && !forceNetworkRefresh && readerFilter == .all {
            let revision = readerNavigationRevision
            Task(priority: .utility) {
                guard revision == self.readerNavigationRevision else { return }
                await self.refreshPublicationEntriesInBackground(for: publication)
            }
            return
        }

        do {
            await refreshPublicationIndex(for: publication)
            guard ownsReaderRequest(context) else { return }
            let page = try await fetchEntriesPage(for: publication, cursor: nil, requestContext: context)
            guard ownsReaderRequest(context) else { return }
            entries = page.entries
            entriesNextCursor = page.cursor
            if readerFilter == .all {
                persistPublicationEntries(publication.publicationId, entries: entries)
            }
            await prefetchThumbnailImages(for: page.entries)
        } catch {
            guard ownsReaderRequest(context) else { return }
            markAppViewUnavailableIfNeeded(error)
            if entries.isEmpty, !ATProtoOAuthService.isUserCancellation(error) {
                errorMessage = error.localizedDescription
            }
        }
    }

    private func refreshPublicationEntriesInBackground(
        for publication: DiscoveredPublication,
        skipEnroll: Bool = true
    ) async {
        guard selectedPublication?.publicationId == publication.publicationId else { return }
        let context = beginReaderRequest()
        do {
            if !skipEnroll {
                await refreshPublicationIndex(for: publication)
                guard ownsReaderRequest(context) else { return }
            }
            let page = try await fetchEntriesPage(for: publication, cursor: nil, requestContext: context)
            guard ownsReaderRequest(context) else { return }
            if readerFilter == .unread {
                (entries, entriesNextCursor) = ReaderUnreadPageMerge.merge(
                    existing: entries, existingCursor: entriesNextCursor, fresh: page.entries, freshCursor: page.cursor
                )
            } else {
                entries = mergeEntryPagesAtTop(existing: entries, freshFirstPage: page.entries)
                if entriesNextCursor == nil {
                    entriesNextCursor = page.cursor
                }
                persistPublicationEntries(publication.publicationId, entries: entries)
            }
            await prefetchThumbnailImages(for: page.entries)
        } catch {
            guard ownsReaderRequest(context) else { return }
            markAppViewUnavailableIfNeeded(error)
        }
    }

    private func restoreLastSelectedPublicationEntriesIfCached() {
        guard selectedPublication == nil,
              case let .publication(publicationId) = feedSelection,
              let coordinator = readerCacheCoordinator,
              let snapshot = try? coordinator.publicationEntries(publicationId),
              !snapshot.isEmpty
        else { return }

        entries = snapshot
        if let publication = publicationMatchingId(publicationId) {
            selectedPublication = publication
            selectedSidebar = .publication(publicationId)
        }
    }

    func loadMoreEntriesIfNeeded(for publication: DiscoveredPublication, triggeredByEntryId entryId: String? = nil) async {
        if let entryId {
            guard entriesPaginationTriggeredForEntryId != entryId else { return }
            entriesPaginationTriggeredForEntryId = entryId
        }
        guard canLoadMoreEntries else { return }
        guard !isLoadingEntries, !isLoadingMoreEntries else { return }
        guard selectedPublication?.publicationId == publication.publicationId else { return }

        let context = beginReaderRequest()
        isLoadingMoreEntries = true
        defer { if isCurrentReaderRequest(context) { isLoadingMoreEntries = false } }

        let cursor = entriesNextCursor
        do {
            let page = try await fetchEntriesPage(for: publication, cursor: cursor, requestContext: context)
            guard ownsReaderRequest(context) else { return }
            entries = mergeEntryPages(existing: entries, newPage: page.entries)
            entriesNextCursor = page.cursor
            if readerFilter == .all {
                persistPublicationEntries(publication.publicationId, entries: entries)
            }
            await prefetchThumbnailImages(for: page.entries)
        } catch {
            guard ownsReaderRequest(context) else { return }
            if entryId != nil {
                entriesPaginationTriggeredForEntryId = nil
            }
            markAppViewUnavailableIfNeeded(error)
        }
    }

    func applyReaderFilter(_ newValue: ReaderFilter) async {
        guard readerListSource.supportsReadState else { return }
        let old = readerFilter
        guard old != newValue else { return }
        invalidateReaderRequests()
        readerFilter = newValue
        newValue.save()

        if old == .unread, newValue == .all {
            if let id = unreadDeferredEntryId {
                await markReadIfNeeded(entryId: id)
            } else if let open = selectedEntry?.entryId {
                await markReadIfNeeded(entryId: open)
            }
            unreadDeferredEntryId = nil
        }

        entriesNextCursor = nil
        entriesPaginationTriggeredForEntryId = nil
        await refreshSelectedArticleFeed()
    }

    func dismissReaderDetail() async {
        if readerListSource.supportsReadState, readerFilter == .unread {
            if let id = unreadDeferredEntryId {
                await markReadIfNeeded(entryId: id)
            } else if let open = selectedEntry?.entryId {
                await markReadIfNeeded(entryId: open)
            }
        }
        unreadDeferredEntryId = nil
        selectedEntry = nil
    }

    func dismissSavedLinkDetail() {
        selectedSavedLink = nil
    }

    func selectEntry(_ item: EntryListItem) async {
        entrySelectionGeneration += 1
        let generation = entrySelectionGeneration

        if readerFilter == .unread {
            if let previous = unreadDeferredEntryId, previous != item.entryId {
                await markReadIfNeeded(entryId: previous)
            }
            unreadDeferredEntryId = item.entryId
        } else {
            unreadDeferredEntryId = nil
        }

        do {
            if let coordinator = readerCacheCoordinator,
               let cached = try coordinator.entryDetail(item.entryId) {
                guard generation == entrySelectionGeneration else { return }
                guard entries.contains(where: { $0.entryId == item.entryId }) else { return }
                selectedEntry = cached
            } else if selectedEntry?.entryId != item.entryId {
                guard generation == entrySelectionGeneration else { return }
                selectedEntry = nil
            }

            let detail: EntryDetail?
            if useAppViewEntryTimelines {
                detail = try await gateway.fetchAppViewEntryDetail(entryId: item.entryId)
            } else {
                detail = nil
            }

            guard generation == entrySelectionGeneration else { return }
            guard entries.contains(where: { $0.entryId == item.entryId }) else { return }

            guard let detail else {
                throw SocialWireError.badResponse("Entry detail unavailable.")
            }

            selectedEntry = detail
            selectedSavedLink = nil
            try? readerCacheCoordinator?.upsertEntryDetail(detail)

            if readerFilter == .all {
                await markReadIfNeeded(entryId: item.entryId)
            }
        } catch {
            guard generation == entrySelectionGeneration else { return }
            markAppViewUnavailableIfNeeded(error)
            // Opening an article is part of routine navigation; if the detail fetch fails we keep
            // any cached selection and let the reader show its placeholder rather than popping a modal.
        }
    }

    func recordExternalEntryOpen(_ item: EntryListItem) async {
        guard readerListSource.supportsReadState else { return }
        await markReadIfNeeded(entryId: item.entryId)
    }

    private func markReadIfNeeded(entryId: String) async {
        guard readAtByEntryId[entryId] == nil else { return }
        guard useAppViewEntryTimelines else { return }

        do {
            let readAt = Date()
            try await writeReadMark(subjectUri: entryId, readAt: readAt)
            var readMap = readAtByEntryId
            readMap[entryId] = readAt
            readAtByEntryId = readMap
            sidebarUnread.bumpReadRevision()
            if let publicationId = publicationId(for: entryId) {
                adjustUnreadCount(publicationId: publicationId, entryId: entryId, delta: -1)
            } else {
                rebuildSidebarTreeViewModel()
            }
        } catch {
            markAppViewUnavailableIfNeeded(error)
            // Auto mark-as-read fires while scrolling/opening articles; a failure here must not
            // interrupt the user with a modal alert.
        }
    }

    func requestKeyboardSection(_ section: NewsRootSection) {
        guard isSignedIn else { return }
        pendingKeyboardSection = section
    }

    func selectAdjacentEntry(offset: Int) async {
        guard isSignedIn, !entries.isEmpty else { return }
        let targetIndex: Int
        if let selectedId = selectedEntry?.entryId,
           let currentIndex = entries.firstIndex(where: { $0.entryId == selectedId }) {
            targetIndex = min(max(currentIndex + offset, 0), entries.count - 1)
        } else {
            targetIndex = offset >= 0 ? 0 : entries.count - 1
        }
        await selectEntry(entries[targetIndex])
    }

    func toggleSelectedEntryReadState() async {
        guard isSignedIn,
              let selectedId = selectedEntry?.entryId,
              let item = entries.first(where: { $0.entryId == selectedId }) else { return }
        await toggleRead(item)
    }

    func toggleReaderUnreadFilter() async {
        guard isSignedIn else { return }
        await applyReaderFilter(readerFilter == .unread ? .all : .unread)
    }

    func refreshActiveKeyboardFeed() async {
        guard isSignedIn else { return }
        switch readerListSource {
        case .readLater, .archive:
            await refreshSavedLinks(force: true)
        case .subscribed, .following:
            await refreshSelectedArticleFeed()
        }
    }

    func toggleRead(_ item: EntryListItem) async {
        guard useAppViewEntryTimelines else { return }
        let markingRead = readAtByEntryId[item.entryId] == nil

        do {
            if markingRead {
                let readAt = Date()
                try await writeReadMark(subjectUri: item.entryId, readAt: readAt)
                var readMap = readAtByEntryId
                readMap[item.entryId] = readAt
                readAtByEntryId = readMap
                sidebarUnread.bumpReadRevision()
                if let publicationId = publicationId(for: item.entryId) {
                    adjustUnreadCount(
                        publicationId: publicationId,
                        entryId: item.entryId,
                        delta: -1
                    )
                } else {
                    rebuildSidebarTreeViewModel()
                }
            } else {
                try await removeReadMark(subjectUri: item.entryId)
                var readMap = readAtByEntryId
                readMap.removeValue(forKey: item.entryId)
                readAtByEntryId = readMap
                sidebarUnread.bumpReadRevision()
                if let publicationId = publicationId(for: item.entryId) {
                    adjustUnreadCount(
                        publicationId: publicationId,
                        entryId: item.entryId,
                        delta: 1
                    )
                } else {
                    rebuildSidebarTreeViewModel()
                }
            }
        } catch {
            markAppViewUnavailableIfNeeded(error)
            // Read-state toggles shouldn't pop a modal; the optimistic UI simply stays unchanged
            // on failure (no mutation happens before the awaited call succeeds).
        }
    }

    /// Foreground checks never start migration. They resume only opted-in history.
    func syncCrossClientReadState() async {
        guard let viewer = viewerDID else { return }
        schedulePortableSync(for: viewer)
        if PDSReadStateSyncService.isEnabled {
            try? await readStateSync.refreshStatus(viewer: viewer)
            guard viewerDID == viewer else { return }
            await readStateSync.flush()
        }
        guard viewerDID == viewer else { return }
        await refreshSidebarUnreadCounts()
        guard viewerDID == viewer else { return }
        await refreshActivePublicationFeedIfNeeded(skipEnroll: true)
    }

    func refreshPublicReadHistoryStatus() async {
        guard PDSReadStateSyncService.isEnabled, let viewer = viewerDID else { return }
        try? await readStateSync.refreshStatus(viewer: viewer)
    }

    func enablePublicReadHistory() async {
        guard PDSReadStateSyncService.isEnabled, let viewer = viewerDID else { return }
        do { try await readStateSync.publishReadHistory(viewer: viewer) }
        catch { if viewerDID == viewer { errorMessage = error.localizedDescription } }
    }

    private func readStateUsesPDS() async throws -> Bool {
        guard PDSReadStateSyncService.isEnabled, let viewer = viewerDID else { return false }
        let usesPDS = try await readStateSync.ensureAuthority(viewer: viewer)
        guard viewerDID == viewer else { throw ReadStateSyncFailure.accountChanged }
        return usesPDS
    }

    private func writeReadMark(subjectUri: String, readAt: Date) async throws {
        guard let viewer = viewerDID else { throw ReadStateSyncFailure.accountChanged }
        if try await readStateUsesPDS() {
            try await readStateSync.setExact(viewer: viewer, subjectUris: [subjectUri], state: .read,
                actedAt: DateFormatters.string(from: readAt))
        } else { try await gateway.upsertReadMark(subjectUri: subjectUri, readAt: readAt, expectedViewer: viewer) }
        guard viewerDID == viewer else { throw ReadStateSyncFailure.accountChanged }
    }

    private func removeReadMark(subjectUri: String) async throws {
        guard let viewer = viewerDID else { throw ReadStateSyncFailure.accountChanged }
        if try await readStateUsesPDS() {
            try await readStateSync.setExact(viewer: viewer, subjectUris: [subjectUri], state: .unread,
                actedAt: DateFormatters.string())
        } else { try await gateway.deleteReadMark(subjectUri: subjectUri, expectedViewer: viewer) }
        guard viewerDID == viewer else { throw ReadStateSyncFailure.accountChanged }
    }

    private func writeAllRead(scope: GatewayMarkAllReadScopeDTO) async throws {
        guard let viewer = viewerDID else { throw ReadStateSyncFailure.accountChanged }
        _ = try await gateway.markAllRead(scope: scope, expectedViewer: viewer)
        guard viewerDID == viewer else { throw ReadStateSyncFailure.accountChanged }
    }

    private func writeReadBefore(scope: GatewayMarkAllReadScopeDTO, before: String) async throws -> MarkReadBeforeResponse {
        guard let viewer = viewerDID else { throw ReadStateSyncFailure.accountChanged }
        if try await readStateUsesPDS() {
            let selection = try await readStateSync.setScope(viewer: viewer, scope: scope, before: before)
            guard viewerDID == viewer else { throw ReadStateSyncFailure.accountChanged }
            let ids = selection.subjectUris ?? []
            return .init(marked: ids.count, entryIds: ids, readAt: selection.actedAt, unreadCounts: [:])
        }
        let result = try await gateway.markReadBefore(scope: scope, before: before, expectedViewer: viewer)
        guard viewerDID == viewer else { throw ReadStateSyncFailure.accountChanged }
        return result
    }

    func purgeIndexedAppViewData() async {
        guard useAppViewEntryTimelines, let viewer = viewerDID else { return }
        do {
            guard try await !readStateUsesPDS() else {
                errorMessage = "Your PDS controls public read history. Purging the index cannot erase those records."
                return
            }
            try await gateway.purgeAppViewPrivacyData(expectedViewer: viewer)
        } catch { if viewerDID == viewer { errorMessage = error.localizedDescription } }
    }

    func createFolder(name: String) async {
        guard let viewerDID else { return }
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }

        let optimisticRkey = OptimisticSidebarMutation.createOptimisticFolderRkey()
        let rollback = captureSidebarLayoutRollback()
        OptimisticSidebarMutation.addOptimisticFolder(
            folders: &folders,
            folderMap: &gatewayFolderMap,
            viewerDid: viewerDID,
            rkey: optimisticRkey,
            name: trimmed
        )
        refreshSidebarUnreadSumCaches()

        do {
            let created = try await pds.createFolder(name: trimmed)
            OptimisticSidebarMutation.replaceOptimisticFolder(
                folders: &folders,
                folderMap: &gatewayFolderMap,
                publicationPrefs: &publicationPrefs,
                optimisticRkey: optimisticRkey,
                created: created,
                name: trimmed
            )
            migrateSidebarFolderExpandKey(
                oldRkey: optimisticRkey,
                newRkey: created.rkey
            )
            persistSidebarSnapshot(viewerDid: viewerDID)
        } catch {
            restoreSidebarLayoutRollback(rollback)
            refreshSidebarUnreadSumCaches()
            errorMessage = error.localizedDescription
        }
    }

    func deleteFolder(_ folder: RepoRecord<FolderRecord>) async {
        let folderRkey = rkey(from: folder.uri)
        let rollback = captureSidebarLayoutRollback()
        OptimisticSidebarMutation.removeFolder(
            folders: &folders,
            folderMap: &gatewayFolderMap,
            subscribedUnfoldered: &gatewaySubscribedUnfoldered,
            publicationPrefs: &publicationPrefs,
            folderRkey: folderRkey
        )
        refreshSidebarUnreadSumCaches()

        do {
            try await pds.deleteFolder(rkey: folderRkey)
            if let viewerDID {
                persistSidebarSnapshot(viewerDid: viewerDID)
            }
        } catch {
            restoreSidebarLayoutRollback(rollback)
            refreshSidebarUnreadSumCaches()
            errorMessage = error.localizedDescription
        }
    }

    func updateFolder(_ folder: RepoRecord<FolderRecord>, name: String, icon: String?) async {
        let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedName.isEmpty else { return }
        let trimmedIcon = icon?.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            try await pds.updateFolder(
                rkey: rkey(from: folder.uri),
                existing: folder.value,
                name: trimmedName,
                icon: trimmedIcon?.isEmpty == false ? trimmedIcon : nil
            )
            await refreshSidebarProjection()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func assign(_ publication: DiscoveredPublication, to folder: RepoRecord<FolderRecord>?, source: String? = nil) async {
        if publication.publicationId.hasPrefix("rss:") {
            do {
                let uri = try await rssSubscriptionSource(publication, selected: source)
                try await pds.changeSkyreaderSubscription(uri: uri, .category(folder?.value.name))
                await refreshSidebarProjection()
            } catch { errorMessage = error.localizedDescription }
            return
        }
        let rollback = captureSidebarLayoutRollback()
        let toFolderRkey = folder.map { rkey(from: $0.uri) }
        OptimisticSidebarMutation.movePublication(
            publication: publication,
            toFolderRkey: toFolderRkey,
            subscribedUnfoldered: &gatewaySubscribedUnfoldered,
            folderMap: &gatewayFolderMap,
            publicationPrefs: &publicationPrefs,
            myPublicationIds: Set(gatewayMyPublications.map(\.publicationId)),
            followingPublicationIds: Set(gatewayFollowingTab.map(\.publicationId))
        )
        refreshSidebarUnreadSumCaches()

        do {
            let existing = publicationPrefs[publication.publicationId]
            try await pds.upsertPublicationPrefs(
                publicationId: publication.publicationId,
                folderId: toFolderRkey,
                existing: existing
            )
            if let viewerDID {
                persistSidebarSnapshot(viewerDid: viewerDID)
            }
        } catch {
            restoreSidebarLayoutRollback(rollback)
            refreshSidebarUnreadSumCaches()
            errorMessage = error.localizedDescription
        }
    }

    func addPublication(input: String, title: String?) async {
        do {
            let result = try await resolvePublication(input: input)
            try await addResolvedPublication(result, title: title)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func resolvePublication(input: String) async throws -> ResolveAddPublicationResultDTO {
        let normalized = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !normalized.isEmpty else { throw SocialWireError.invalidURL }
        let looksLikeURL = normalized.contains("://") || normalized.contains("/") || normalized.contains("?")
        let candidate = normalized.contains("://") ? normalized : "https://" + normalized
        if looksLikeURL && !normalized.hasPrefix("at://") && !SkyreaderSubscriptions.safeURL(candidate) {
            throw SocialWireError.badResponse("Enter a public feed URL without credentials or a personal key.")
        }
        let response = try await gateway.resolveAddPublication(input: normalized)
        if let result = response.result { return result }
        throw SocialWireError.badResponse(response.error ?? "Publication could not be resolved.")
    }

    func addResolvedPublication(
        _ result: ResolveAddPublicationResultDTO,
        title: String? = nil, destination: SkyreaderFeedDestination = .privateSpace
    ) async throws {
        switch result.kind {
        case "standard-site":
            guard let publicationAtUri = result.publicationAtUri else {
                throw SocialWireError.badResponse("The publication record is missing.")
            }
            try await pds.createPublicationSubscription(publication: publicationAtUri)
        case "rss":
            guard let feedUrl = result.feedUrl else {
                throw SocialWireError.badResponse("The feed URL is missing.")
            }
            try await pds.createSkyreaderSubscription(
                feedURL: rss.normalizeFeedURL(feedUrl),
                title: title ?? result.title,
                siteURL: result.siteUrl, destination: destination
            )
        default:
            throw SocialWireError.badResponse("This publication type is not supported.")
        }
        await refreshAll()
    }

    func isSubscribed(to result: ResolveAddPublicationResultDTO, destination: SkyreaderFeedDestination = .privateSpace) -> Bool {
        if let publicationAtUri = result.publicationAtUri {
            return subscribedPublications.contains {
                normalizeATRepoParam($0.publicationId) == normalizeATRepoParam(publicationAtUri)
                    || normalizeATRepoParam($0.subscriptionPublicationId ?? "")
                        == normalizeATRepoParam(publicationAtUri)
            }
        }
        if let feedUrl = result.feedUrl {
            let publicationId = rss.publicationID(normalizedFeedURL: rss.normalizeFeedURL(feedUrl))
            return subscribedPublications.contains { row in
                row.publicationId == publicationId && (destination != .publicRepo || row.rssSubscriptionSources.contains { $0.hasPrefix("at://") })
            }
        }
        return false
    }

    func subscribe(to publication: DiscoveredPublication) async {
        defer { socialEmbedViewerState.invalidate() }
        do {
            if let feedURL = rss.normalizedFeedURL(from: publication.publicationId) {
                try await pds.createSkyreaderSubscription(
                    feedURL: feedURL,
                    title: publication.title,
                    siteURL: publication.publicationSiteUrls.first
                )
            } else {
                try await pds.createPublicationSubscription(
                    publication: publication.subscriptionPublicationId ?? publication.publicationId
                )
            }
            await refreshAll()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func unsubscribe(from publication: DiscoveredPublication, source: String? = nil) async {
        defer { socialEmbedViewerState.invalidate() }
        do {
            if publication.publicationId.hasPrefix("rss:") {
                let uri = try await rssSubscriptionSource(publication, selected: source)
                try await pds.changeSkyreaderSubscription(uri: uri, .delete)
            } else {
                let targetKeys = Set(publicationSubscriptionMatchKeys(for: publication))
                let subscriptions = try await pds.listPublicationSubscriptions()
                guard let record = subscriptions.first(where: { subscription in
                    var keys = Set<String>()
                    addPublicationSubscriptionLookupKeys(
                        into: &keys,
                        value: subscription.value.publication
                    )
                    return !targetKeys.isDisjoint(with: keys)
                }) else { return }
                try await pds.deletePublicationSubscription(rkey: rkey(from: record.uri))
            }
            await refreshAll()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func renameSkyreaderSubscription(_ publication: DiscoveredPublication, source: String, title: String) async {
        do {
            let uri = try await rssSubscriptionSource(publication, selected: source)
            let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
            try await pds.changeSkyreaderSubscription(uri: uri, .customTitle(name.isEmpty ? nil : name))
            await refreshSidebarProjection()
        } catch { errorMessage = error.localizedDescription }
    }

    private func rssSubscriptionSource(_ publication: DiscoveredPublication, selected: String?) async throws -> String {
        var sources = publication.rssSubscriptionSources
        if sources.isEmpty, let raw = rss.normalizedFeedURL(from: publication.publicationId), let feed = OPMLParser.normalizeFeedURL(raw) {
            let records = try await pds.listSkyreaderSubscriptions()
            sources = records.filter { $0.value.feedUrl.flatMap(OPMLParser.normalizeFeedURL) == feed }.map(\.uri)
        }
        return try SkyreaderSubscriptions.selectedSource(selected, from: sources)
    }

    func existingSkyreaderFeedURLs(destination: SkyreaderFeedDestination) async throws -> Set<String> {
        let records = try await pds.listSkyreaderSubscriptions(publicOnly: destination == .publicRepo)
        return Set(records.compactMap { record in
            record.value.feedUrl.flatMap(OPMLParser.normalizeFeedURL)
        })
    }

    func importOPMLFeeds(
        _ feeds: [OPMLFeed], destination: SkyreaderFeedDestination = .privateSpace,
        progress: @escaping @MainActor (_ completed: Int, _ total: Int) -> Void
    ) async -> [OPMLImportFailure] {
        let viewer = viewerDID
        let failures = await OPMLImportModel.writeFeeds(feeds, progress: progress) { feed in
            guard let viewer, self.viewerDID == viewer else { throw ReadStateSyncFailure.accountChanged }
            try await self.pds.createSkyreaderSubscription(feedURL: feed.feedURL, title: feed.title, siteURL: feed.siteURL,
                category: feed.category, destination: destination, expectedViewer: viewer)
        }
        if viewerDID == viewer { await refreshAll() }
        return failures
    }

    var currentSavedLinks: [MergedLatrSave] {
        readerListSource == .archive ? archivedSavedLinks : savedLinks
    }

    var filteredCurrentSavedLinks: [MergedLatrSave] {
        return currentSavedLinks.filter { save in
            let matchesSource = selectedSavedSourceKey.map { sourceKey in
                savedFeedSourceKey(for: save) == sourceKey
            } ?? true
            let matchesTag = selectedSavedTag.map { selectedTag in
                save.tags.contains(selectedTag)
            } ?? true
            return matchesSource && matchesTag
        }
    }

    var currentSavedTagCounts: [SavedTagCount] {
        SavedTagCatalog.counts(in: currentSavedLinks)
    }

    var currentSavedFeedSources: [SavedFeedSource] {
        var models: [String: SavedLinkPublicationChipModel] = [:]
        var counts: [String: Int] = [:]
        for save in currentSavedLinks {
            guard let key = savedFeedSourceKey(for: save),
                  let model = resolvedSavedLinkPublicationChip(for: save)
            else { continue }
            models[key] = model
            counts[key, default: 0] += 1
        }
        return models.map { key, model in
            SavedFeedSource(id: key, model: model, count: counts[key] ?? 0)
        }
        .sorted { $0.model.name.localizedCaseInsensitiveCompare($1.model.name) == .orderedAscending }
    }

    func selectSavedFeedSource(_ source: SavedFeedSource) {
        invalidateReaderRequests()
        selectedSavedSourceKey = source.id
        selectedSavedLink = nil
        feedSelection = .savedSource(readerListSource, source.id)
        if let viewerDID {
            FeedSelectionStorage.save(feedSelection, viewerDid: viewerDID)
        }
    }

    func clearSavedFeedSource() {
        invalidateReaderRequests()
        selectedSavedSourceKey = nil
        selectedSavedLink = nil
        feedSelection = .topLevel(readerListSource)
        if let viewerDID {
            FeedSelectionStorage.save(feedSelection, viewerDid: viewerDID)
        }
    }

    func selectSavedTag(_ tag: String?) {
        selectedSavedTag = tag
        selectedSavedLink = nil
        if let viewerDID {
            SavedTagSelectionStorage.save(tag, viewerDid: viewerDID)
            savedTagSelectionViewerDid = viewerDID
        }
    }

    private func restorePersistedFeedSelectionIfPossible() async {
        guard let selection = pendingRestoredFeedSelection else { return }
        guard pendingRestorationRevision == readerNavigationRevision else {
            pendingRestoredFeedSelection = nil
            pendingRestorationRevision = nil
            return
        }
        pendingRestorationRevision = nil
        switch selection {
        case .topLevel(let source):
            guard visibleReaderListSources.contains(source) else {
                pendingRestoredFeedSelection = nil
                return
            }
            pendingRestoredFeedSelection = nil
            applyReaderListSource(source, persist: true)
        case .folder(let folderRkey):
            guard folders.contains(where: { rkey(from: $0.uri) == folderRkey }) else {
                pendingRestoredFeedSelection = nil
                return
            }
            pendingRestoredFeedSelection = nil
            await selectFolderFeed(folderRkey: folderRkey)
        case .standardList(let uri):
            guard let list = standardReaderLists.lists.first(where: { $0.uri == uri }) else {
                pendingRestoredFeedSelection = nil
                return
            }
            pendingRestoredFeedSelection = nil
            await selectStandardReaderList(list)
        case .publication(let publicationId):
            guard let publication = publication(forId: publicationId) else {
                pendingRestoredFeedSelection = nil
                return
            }
            pendingRestoredFeedSelection = nil
            if feedSelection != selection || selectedPublication == nil {
                await selectPublication(publication)
            }
        case .savedSource(let source, let sourceId):
            guard source == .readLater || source == .archive,
                  feedPreferences.visibleFeeds.contains(source)
            else {
                pendingRestoredFeedSelection = nil
                return
            }
            pendingRestoredFeedSelection = nil
            applyReaderListSource(source, persist: true)
            let navigationRevision = readerNavigationRevision
            let restoringViewer = viewerDID
            await refreshSavedLinks()
            guard !Task.isCancelled, readerNavigationRevision == navigationRevision,
                  viewerDID == restoringViewer, feedSelection == .topLevel(source) else { return }
            guard let savedSource = currentSavedFeedSources.first(where: { $0.id == sourceId }) else {
                pendingRestoredFeedSelection = nil
                return
            }
            pendingRestoredFeedSelection = nil
            selectSavedFeedSource(savedSource)
        }
    }

    private func savedFeedSourceKey(for save: MergedLatrSave) -> String? {
        guard let chip = resolvedSavedLinkPublicationChip(for: save) else { return nil }
        if let host = chip.homepageURL?.host?.lowercased() {
            return "site:\(host.replacingOccurrences(of: "^www\\.", with: "", options: .regularExpression))"
        }
        let normalized = chip.name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return normalized.isEmpty ? nil : "site:\(normalized)"
    }

    private func resetSavedLinkSessionState() {
        savedLinksRefreshCoordinator.reset()
        attemptedBookmarkMigration = false
        savedLinksPrewarmTask?.cancel()
        savedLinksPrewarmTask = nil
        savedLinksPrewarmID = UUID()
        savedLinksSnapshotViewerDID = nil
        savedPreviewCache = SavedLinkPreviewCache()
        savedPreviewCacheViewerDID = nil
        savedPreviewRequests = []
        savedLinks = []
        archivedSavedLinks = []
    }

    private func ownsSavedLinkRequest(_ identity: ReaderSessionIdentity) -> Bool {
        !Task.isCancelled && identity.matches(session: authService.session, loginIdentity: authService.loginIdentity)
    }

    func enrichSavedLinkPreview(_ save: MergedLatrSave) async {
        guard !isSembleReadLaterEnabled, save.needsPreview, let viewerDID else { return }
        let identity = ReaderSessionIdentity(session: authService.session, loginIdentity: authService.loginIdentity)
        guard ownsSavedLinkRequest(identity) else { return }
        let key = "\(authService.loginIdentity)|\(save.id)"
        restoreSavedPreviewCache(viewerDID: viewerDID)
        if let cached = savedPreviewCache.metadata(for: save.id) {
            LoadingDiagnostics.log("preview cache-hit")
            applySavedPreview(cached, to: save.id)
            return
        }
        guard savedPreviewRequests.insert(key).inserted else { return }
        defer { savedPreviewRequests.remove(key) }

        var metadata = LatrSaveMetadata()
        var url = save.url
        if url == nil, let subject = save.subjectUri {
            let detail = try? await gateway.fetchAppViewEntryDetail(entryId: subject)
            guard ownsSavedLinkRequest(identity) else { return }
            if let detail {
                metadata.title = detail.title
                metadata.publishedAt = detail.publishedAt
                metadata.linkedWebUrl = detail.canonicalURL?.absoluteString
                url = detail.canonicalURL
            }
        }
        if let url, ["http", "https"].contains(url.scheme?.lowercased() ?? "") {
            let preview = try? await latrGateway.preview(for: url)
            guard ownsSavedLinkRequest(identity) else { return }
            if let preview {
                metadata.title = metadata.title ?? preview.title
                metadata.excerpt = preview.description
                metadata.image = preview.image
                metadata.site = preview.siteName
                metadata.author = preview.author
            }
        }
        guard ownsSavedLinkRequest(identity),
              metadata.title != nil || metadata.image != nil || metadata.excerpt != nil else { return }
        savedPreviewCache.store(metadata, for: save.id)
        if let body = try? JSONEncoder().encode(savedPreviewCache) {
            try? readerCacheCoordinator?.upsertGatewayResponse(
                cacheKey: SavedLinkPreviewCache.storageKey(viewerDID: viewerDID),
                etag: nil,
                body: body
            )
        }
        applySavedPreview(metadata, to: save.id)
    }

    private func restoreSavedPreviewCache(viewerDID: String) {
        guard savedPreviewCacheViewerDID != viewerDID, let readerCacheCoordinator else { return }
        savedPreviewCache = readerCacheCoordinator.gatewayCachedBody(
            for: SavedLinkPreviewCache.storageKey(viewerDID: viewerDID)
        ).flatMap { try? JSONDecoder().decode(SavedLinkPreviewCache.self, from: $0) } ?? SavedLinkPreviewCache()
        savedPreviewCacheViewerDID = viewerDID
    }

    private func applySavedPreview(_ metadata: LatrSaveMetadata, to id: String) {
        // Merge into current rows so an in-flight preview cannot undo tag edits or archive actions.
        if let index = savedLinks.firstIndex(where: { $0.id == id }) {
            savedLinks[index] = savedLinks[index].mergingPreview(metadata)
        }
        if let index = archivedSavedLinks.firstIndex(where: { $0.id == id }) {
            archivedSavedLinks[index] = archivedSavedLinks[index].mergingPreview(metadata)
        }
    }

    func refreshSavedLinks(force: Bool = true) async {
        if isSembleReadLaterEnabled {
            await refreshSembleCollection()
            return
        }
        guard let viewerDID else { return }
        let identity = ReaderSessionIdentity(session: authService.session, loginIdentity: authService.loginIdentity)
        guard ownsSavedLinkRequest(identity) else { return }
        restoreSavedPreviewCache(viewerDID: viewerDID)
        restoreSavedLinksSnapshot(viewerDID: viewerDID)
        scheduleSavedLinksPrewarm(viewerDID: viewerDID)
        await savedLinksRefreshCoordinator.refresh(force: force) { [weak self] in
            guard let self, self.ownsSavedLinkRequest(identity) else { return false }
            return await self.loadSavedLinks(viewerDID: viewerDID, identity: identity)
        }
    }

    private func loadSavedLinks(viewerDID: String, identity: ReaderSessionIdentity) async -> Bool {
        guard ownsSavedLinkRequest(identity) else { return false }
        let start = ProcessInfo.processInfo.systemUptime
        var outcome = "failed"
        defer { LoadingDiagnostics.log("saved-refresh end outcome=\(outcome) totalMs=\(LoadingDiagnostics.milliseconds(since: start)) active=\(savedLinks.count) archived=\(archivedSavedLinks.count)") }
        do {
            restoreSavedTagSelectionIfNeeded()
            if !attemptedBookmarkMigration {
                attemptedBookmarkMigration = true
                do {
                    let migrationStart = ProcessInfo.processInfo.systemUptime
                    defer { LoadingDiagnostics.log("saved-migration ms=\(LoadingDiagnostics.milliseconds(since: migrationStart))") }
                    let conflicts = try await latrGateway.migrateLegacyIfNeeded(viewerDID: viewerDID)
                    guard ownsSavedLinkRequest(identity) else { return false }
                    if conflicts > 0 {
                        errorMessage = "\(conflicts) legacy bookmark conflict\(conflicts == 1 ? " was" : "s were") left unchanged and will be retried later."
                    }
                } catch {
                    guard ownsSavedLinkRequest(identity) else { return false }
                    attemptedBookmarkMigration = false
                    if Task.isCancelled || ATProtoOAuthService.isUserCancellation(error) { return false }
                    // Existing bookmarks remain readable when legacy migration is unavailable.
                    // Keep migration retryable on the next refresh.
                    errorMessage = error.localizedDescription
                }
            }
            let bookmarks = try await latrGateway.listBookmarks { [weak self] page in
                guard let self, self.ownsSavedLinkRequest(identity) else { return }
                // Keep cached later pages visible until the complete refresh replaces them.
                let fetchedIDs = Set(page.map(\.id))
                let remaining = (savedLinks + archivedSavedLinks).filter { !fetchedIDs.contains($0.id) }
                let visible = (page + remaining).map { save in
                    savedPreviewCache.metadata(for: save.id).map { save.mergingPreview($0) } ?? save
                }.sorted { $0.savedAt > $1.savedAt }
                savedLinks = visible.filter { ($0.state ?? "unread") != "archived" }
                archivedSavedLinks = visible.filter { ($0.state ?? "unread") == "archived" }
                LoadingDiagnostics.log("saved-list painted rows=\(page.count)")
            }
            guard ownsSavedLinkRequest(identity) else { return false }
            let enriched = bookmarks.map { save in
                savedPreviewCache.metadata(for: save.id).map { save.mergingPreview($0) } ?? save
            }
            savedLinks = enriched.filter { ($0.state ?? "unread") != "archived" }
            archivedSavedLinks = enriched.filter { ($0.state ?? "unread") == "archived" }
            savedLinksSnapshotViewerDID = viewerDID
            persistSavedLinksSnapshot(viewerDID: viewerDID)
            scheduleSavedLinksPrewarm(viewerDID: viewerDID)
            outcome = "success"
            return true
        } catch {
            // Passive refresh (runs on pane appear and after mutations). Keep whatever links are
            // already shown and don't interrupt navigation with a modal alert.
            return false
        }
    }

    private func restoreSavedLinksSnapshot(viewerDID: String) {
        guard savedLinksSnapshotViewerDID != viewerDID, let readerCacheCoordinator else { return }
        savedLinksSnapshotViewerDID = viewerDID
        restoreSavedPreviewCache(viewerDID: viewerDID)
        guard let body = readerCacheCoordinator.gatewayCachedBody(for: SavedLinksSnapshot.storageKey(viewerDID: viewerDID)),
              let snapshot = try? JSONDecoder().decode(SavedLinksSnapshot.self, from: body),
              snapshot.isUsable() else { return }
        func enriched(_ save: MergedLatrSave) -> MergedLatrSave {
            savedPreviewCache.metadata(for: save.id).map { save.mergingPreview($0) } ?? save
        }
        savedLinks = snapshot.active.map(enriched)
        archivedSavedLinks = snapshot.archived.map(enriched)
        LoadingDiagnostics.log("saved-snapshot restored active=\(savedLinks.count) archived=\(archivedSavedLinks.count)")
    }

    private func persistSavedLinksSnapshot(viewerDID: String) {
        guard self.viewerDID == viewerDID, savedLinksSnapshotViewerDID == viewerDID,
              let body = try? JSONEncoder().encode(SavedLinksSnapshot(active: savedLinks, archived: archivedSavedLinks)) else { return }
        try? readerCacheCoordinator?.upsertGatewayResponse(
            cacheKey: SavedLinksSnapshot.storageKey(viewerDID: viewerDID), etag: nil, body: body
        )
    }

    private func scheduleSavedLinksPrewarm(viewerDID: String) {
        guard savedLinksPrewarmTask == nil, !savedLinks.isEmpty, !isSembleReadLaterEnabled else { return }
        let identity = ReaderSessionIdentity(session: authService.session, loginIdentity: authService.loginIdentity)
        let requestID = UUID()
        savedLinksPrewarmID = requestID
        savedLinksPrewarmTask = Task(priority: .utility) { [weak self] in
            guard let self else { return }
            defer {
                if savedLinksPrewarmID == requestID { savedLinksPrewarmTask = nil }
            }
            // Let the initial feed paint before warming a small, bounded viewport.
            do { try await Task.sleep(for: .seconds(1)) } catch { return }
            guard ownsSavedLinkRequest(identity) else { return }
            let rows = Array(savedLinks.prefix(12))
            let thumbnails = rows.compactMap { $0.image.flatMap(URL.init(string:)) }
            let favicons = rows.compactMap { resolvedSavedLinkPublicationChip(for: $0)?.faviconURL }
            // Match rendered sizes so prefetch and visible rows share decoded cache entries.
            await ImageCacheService.shared.prefetch(urls: thumbnails, maxPixelSize: 400, concurrency: 2)
            guard ownsSavedLinkRequest(identity) else { return }
            await ImageCacheService.shared.prefetch(urls: favicons, maxPixelSize: 32, concurrency: 2)
            for save in rows.filter({ $0.needsPreview }).prefix(4) {
                guard ownsSavedLinkRequest(identity) else { return }
                await enrichSavedLinkPreview(save)
                guard ownsSavedLinkRequest(identity) else { return }
                if let updated = savedLinks.first(where: { $0.id == save.id }),
                   let image = updated.image.flatMap(URL.init(string:)) {
                    await ImageCacheService.shared.prefetch(urls: [image], maxPixelSize: 400, concurrency: 1)
                }
            }
        }
    }

    private func restoreSavedTagSelectionIfNeeded() {
        guard let viewerDID, savedTagSelectionViewerDid != viewerDID else { return }
        selectedSavedTag = SavedTagSelectionStorage.load(viewerDid: viewerDID)
        savedTagSelectionViewerDid = viewerDID
    }

    private func applyOptimisticLatrArchive(_ save: MergedLatrSave) {
        savedLinks.removeAll { $0.id == save.id }
        if !archivedSavedLinks.contains(where: { $0.id == save.id }) {
            var archived = save
            archived = archived.withState("archived")
            archivedSavedLinks.insert(archived, at: 0)
        }
    }

    private func applyOptimisticLatrUnarchive(_ save: MergedLatrSave) {
        archivedSavedLinks.removeAll { $0.id == save.id }
        if !savedLinks.contains(where: { $0.id == save.id }) {
            var active = save
            active = active.withState("unread")
            savedLinks.insert(active, at: 0)
        }
    }

    private func applyOptimisticLatrDelete(_ save: MergedLatrSave) {
        savedLinks.removeAll { $0.id == save.id }
        archivedSavedLinks.removeAll { $0.id == save.id }
    }

    private func replaceSavedLink(_ replacement: MergedLatrSave) {
        if let index = savedLinks.firstIndex(where: { $0.itemRkey == replacement.itemRkey }) {
            savedLinks[index] = replacement
        }
        if let index = archivedSavedLinks.firstIndex(where: { $0.itemRkey == replacement.itemRkey }) {
            archivedSavedLinks[index] = replacement
        }
        if selectedSavedLink?.itemRkey == replacement.itemRkey {
            selectedSavedLink = replacement
        }
    }

    func saveCurrentEntry() async {
        guard let selectedEntry else { return }
        await saveEntry(
            entryId: selectedEntry.entryId,
            url: selectedEntry.canonicalURL,
            title: selectedEntry.title
        )
    }

    func saveEntry(
        entryId: String,
        url: URL?,
        title: String?,
        excerpt: String? = nil,
        linkedWebURL: String? = nil,
        tags: [String]? = nil,
        note: String? = nil
    ) async {
        if isSembleReadLaterEnabled {
            await saveEntryToSemble(
                entryId: entryId,
                url: url,
                title: title,
                linkedWebURL: linkedWebURL,
                note: note
            )
            return
        }
        do {
            let subject = url?.absoluteString
                ?? linkedWebURL?.trimmingCharacters(in: .whitespacesAndNewlines)
                ?? entryId
            try await latrGateway.save(subject: subject, tags: tags)
            await refreshSavedLinks()
        } catch {
            errorMessage = "Couldn't save this article to Read Later. \(error.localizedDescription)"
        }
    }

    func loadOwnedSembleCollections() async {
        guard let viewerDID else { return }
        isLoadingSemble = true
        defer { isLoadingSemble = false }
        do {
            var rows: [SembleCollectionSummary] = []
            var cursor: String?
            repeat {
                let page = try await gateway.fetchSembleCollections(cursor: cursor)
                rows.append(contentsOf: page.collections)
                cursor = page.cursor
            } while cursor != nil
            sembleCollections = rows
                .filter { $0.ownerDID == viewerDID }
                .sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
        } catch {
            errorMessage = "Couldn't load your Semble collections. \(error.localizedDescription)"
        }
    }

    func configureReadLater(serviceID: String, sembleCollection selection: SembleCollectionSummary? = nil) async {
        if serviceID == "semble", selection == nil {
            errorMessage = "Choose a Semble collection before using it for Saved."
            return
        }
        do {
            try await pds.upsertReadLaterPreference(serviceID: serviceID, sembleCollection: selection)
            let previous = preferencesFromGateway
            let now = DateFormatters.string()
            var connections = previous?.readLaterConnections ?? [:]
            if let selection {
                connections["semble"] = ReadLaterConnectionPreferenceRecord(
                    connectedAt: now,
                    collectionUri: selection.uri,
                    collectionName: selection.name
                )
            }
            preferencesFromGateway = PreferencesRecord(
                type: PDSRecordService.preferences,
                readLaterService: serviceID,
                readLaterConnections: connections.isEmpty ? nil : connections,
                visibleFeeds: previous?.visibleFeeds,
            showWire: previous?.showWire,
            showCircle: previous?.showCircle,
            showFinance: previous?.showFinance,
            hideFinancePerformance: previous?.hideFinancePerformance,
            hideFinanceCrypto: previous?.hideFinanceCrypto,
            showSports: previous?.showSports,
            hideSportsScores: previous?.hideSportsScores,
            showToolsSection: previous?.showToolsSection,
            hiddenTools: previous?.hiddenTools,
            showSocial: previous?.showSocial,
            showPodcasts: previous?.showPodcasts,
                showTopLevelFeedUnreadCounts: previous?.showTopLevelFeedUnreadCounts,
                feedsWithUnreadCounts: previous?.feedsWithUnreadCounts,
                rssArticleOpenMode: previous?.rssArticleOpenMode,
                articleLabelPreferences: previous?.articleLabelPreferences,
                appleAppearance: previous?.appleAppearance,
                webAppearance: previous?.webAppearance,
                createdAt: previous?.createdAt ?? now,
                updatedAt: now
            )
            selectedSavedLink = nil
            selectedSembleItem = nil
            if serviceID == "semble" {
                sembleCollectionUnavailable = false
                sembleCollectionLoadFailed = false
                await refreshSembleCollection()
            } else {
                await refreshSavedLinks()
            }
        } catch {
            errorMessage = "Couldn't update the Saved provider. \(error.localizedDescription)"
        }
    }

    func refreshSembleCollection() async {
        guard let viewerDID, let collectionURI = configuredSembleCollectionURI else {
            sembleCollection = nil
            sembleItems = []
            sembleCollectionUnavailable = false
            sembleCollectionLoadFailed = false
            return
        }
        let cacheKey = Self.sembleCollectionCacheKey(viewerDID: viewerDID, collectionURI: collectionURI)
        var restoredCache = false
        if let body = readerCacheCoordinator?.gatewayCachedBody(for: cacheKey),
           let cached = try? JSONDecoder().decode(SembleCollectionItemsPage.self, from: body)
        {
            applySemblePage(cached)
            restoredCache = true
        }
        if !restoredCache { isLoadingSemble = true }
        defer { isLoadingSemble = false }

        do {
            var cursor: String?
            var collection: SembleCollectionSummary?
            var items: [SembleCollectionItem] = []
            var membershipComplete = true
            var recordLinksComplete = true
            repeat {
                let page = try await gateway.fetchSembleCollection(
                    collectionURI: collectionURI,
                    cursor: cursor
                )
                collection = page.collection
                items.append(contentsOf: page.items)
                membershipComplete = membershipComplete && page.membershipComplete
                recordLinksComplete = recordLinksComplete && page.recordLinksComplete
                cursor = page.cursor
            } while cursor != nil
            guard let collection else { return }
            let page = SembleCollectionItemsPage(
                collection: collection,
                items: items,
                cursor: nil,
                membershipComplete: membershipComplete,
                recordLinksComplete: recordLinksComplete
            )
            applySemblePage(page)
            sembleCollectionUnavailable = false
            sembleCollectionLoadFailed = false
            if let body = try? JSONEncoder().encode(page) {
                try? readerCacheCoordinator?.upsertGatewayResponse(cacheKey: cacheKey, etag: nil, body: body)
            }
        } catch let error as SocialWireError {
            if case .sembleCollectionUnavailable = error {
                sembleCollectionUnavailable = true
                sembleCollectionLoadFailed = false
                sembleCollection = nil
                sembleItems = []
                selectedSembleItem = nil
            } else {
                sembleCollectionLoadFailed = true
            }
            if !restoredCache {
                errorMessage = "Couldn't load the Semble collection. \(error.localizedDescription)"
            }
        } catch {
            sembleCollectionLoadFailed = true
            if !restoredCache {
                errorMessage = "Couldn't load the Semble collection. \(error.localizedDescription)"
            }
        }
    }

    func removeSembleItem(_ item: SembleCollectionItem) async {
        guard let collectionURI = configuredSembleCollectionURI else { return }
        let snapshot = sembleItems
        sembleItems.removeAll { $0.id == item.id }
        if selectedSembleItem?.id == item.id { selectedSembleItem = nil }
        do {
            try await sembleRecords.removeMembership(item: item, collectionURI: collectionURI)
            await refreshSembleCollection()
        } catch {
            sembleItems = snapshot
            errorMessage = "Couldn't remove this card from the collection. \(error.localizedDescription)"
        }
    }

    func addSembleNote(_ text: String, to item: SembleCollectionItem) async {
        guard let cardCID = item.cardCid else {
            errorMessage = "This Semble card is missing the CID required for a note."
            return
        }
        do {
            _ = try await sembleRecords.addNote(text, to: StrongRef(uri: item.cardUri, cid: cardCID))
            await refreshSembleCollection()
        } catch {
            errorMessage = "Couldn't add the note. \(error.localizedDescription)"
        }
    }

    func updateSembleNote(_ text: String, on item: SembleCollectionItem) async {
        guard let note = item.note, let noteURI = note.uri, let cardCID = item.cardCid else { return }
        do {
            try await sembleRecords.updateNote(
                uri: noteURI,
                text: text,
                parentCard: StrongRef(uri: item.cardUri, cid: cardCID)
            )
            await refreshSembleCollection()
        } catch {
            errorMessage = "Couldn't update the note. \(error.localizedDescription)"
        }
    }

    func loadSembleConnections(for item: SembleCollectionItem) async {
        guard let url = item.url else {
            sembleConnections = []
            return
        }
        do {
            var rows: [SembleConnection] = []
            var cursor: String?
            repeat {
                let page = try await gateway.fetchSembleConnections(url: url, cursor: cursor)
                rows.append(contentsOf: page.connections)
                cursor = page.cursor
            } while cursor != nil
            sembleConnections = rows
        } catch {
            sembleConnections = []
        }
    }

    func createSembleConnection(
        from source: SembleCollectionItem,
        to target: SembleCollectionItem,
        connectionType: String?,
        note: String?
    ) async {
        do {
            _ = try await sembleRecords.createConnection(
                source: source.cardUri,
                target: target.cardUri,
                connectionType: connectionType,
                note: note
            )
            await loadSembleConnections(for: source)
        } catch {
            errorMessage = "Couldn't create the Semble connection. \(error.localizedDescription)"
        }
    }

    func updateSembleConnection(
        _ connection: SembleConnection,
        from source: SembleCollectionItem,
        to target: SembleCollectionItem,
        connectionType: String?,
        note: String?
    ) async {
        guard connection.editable, let connectionURI = connection.uri else { return }
        do {
            try await sembleRecords.updateConnection(
                uri: connectionURI,
                source: source.cardUri,
                target: target.cardUri,
                connectionType: connectionType,
                note: note,
                createdAt: connection.createdAt ?? DateFormatters.string()
            )
            await loadSembleConnections(for: source)
        } catch {
            errorMessage = "Couldn't update the Semble connection. \(error.localizedDescription)"
        }
    }


    func resumeSembleSave() async {
        guard let pendingSembleSaveRetry else { return }
        do {
            try await sembleRecords.resumeSave(pendingSembleSaveRetry)
            self.pendingSembleSaveRetry = nil
            await refreshSembleCollection()
        } catch {
            errorMessage = "Couldn't finish adding this card to the collection. \(error.localizedDescription)"
        }
    }

    private func saveEntryToSemble(
        entryId: String,
        url: URL?,
        title: String?,
        linkedWebURL: String?,
        note: String?
    ) async {
        guard let collectionURI = configuredSembleCollectionURI else {
            errorMessage = "Choose a Semble collection in Settings before saving."
            return
        }
        guard !sembleCollectionUnavailable else {
            errorMessage = "Choose another Semble collection in Settings before saving."
            return
        }
        let rawURL = url?.absoluteString
            ?? linkedWebURL?.trimmingCharacters(in: .whitespacesAndNewlines)
            ?? (entryId.hasPrefix("http") ? entryId : nil)
        guard let rawURL, let normalizedURL = SembleRecordService.normalizeURL(rawURL) else {
            errorMessage = "This article doesn't have a web URL Semble can save."
            return
        }
        if sembleItems.contains(where: { $0.url.flatMap(SembleRecordService.normalizeURL) == normalizedURL }) {
            return
        }
        do {
            switch try await sembleRecords.saveURL(normalizedURL, title: title, to: collectionURI) {
            case .saved(let card):
                pendingSembleSaveRetry = nil
                if let note, !note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    _ = try await sembleRecords.addNote(note, to: card)
                }
                await refreshSembleCollection()
            case .membershipRetry(let retry, let message):
                pendingSembleSaveRetry = retry
                errorMessage = "The card was created, but adding it to the collection needs to be resumed. \(message)"
            }
        } catch {
            errorMessage = "Couldn't save this article to Semble. \(error.localizedDescription)"
        }
    }

    private func applySemblePage(_ page: SembleCollectionItemsPage) {
        sembleCollection = page.collection
        sembleItems = page.items
        if let selectedID = selectedSembleItem?.id {
            selectedSembleItem = page.items.first { $0.id == selectedID }
        }
    }

    nonisolated static func sembleCollectionCacheKey(viewerDID: String, collectionURI: String) -> String {
        "semble:v1|viewer=\(viewerDID)|provider=semble|collection=\(collectionURI)"
    }

    func archive(_ save: MergedLatrSave) async {
        let mutationViewerDID = viewerDID
        let mutationIdentity = ReaderSessionIdentity(session: authService.session, loginIdentity: authService.loginIdentity)
        defer {
            if let mutationViewerDID, ownsSavedLinkRequest(mutationIdentity) {
                persistSavedLinksSnapshot(viewerDID: mutationViewerDID)
            }
        }
        let snapshotActive = savedLinks
        let snapshotArchived = archivedSavedLinks
        applyOptimisticLatrArchive(save)
        if selectedSavedLink?.id == save.id {
            selectedSavedLink = nil
        }
        do {
            try await latrGateway.archive(bookmarkURI: save.itemRkey)
            await refreshSavedLinks()
        } catch {
            savedLinks = snapshotActive
            archivedSavedLinks = snapshotArchived
            errorMessage = "Couldn't archive this link. \(error.localizedDescription)"
        }
    }

    func unarchive(_ save: MergedLatrSave) async {
        let mutationViewerDID = viewerDID
        let mutationIdentity = ReaderSessionIdentity(session: authService.session, loginIdentity: authService.loginIdentity)
        defer {
            if let mutationViewerDID, ownsSavedLinkRequest(mutationIdentity) {
                persistSavedLinksSnapshot(viewerDID: mutationViewerDID)
            }
        }
        let snapshotActive = savedLinks
        let snapshotArchived = archivedSavedLinks
        applyOptimisticLatrUnarchive(save)
        if selectedSavedLink?.id == save.id {
            selectedSavedLink = nil
        }
        do {
            try await latrGateway.unarchive(bookmarkURI: save.itemRkey)
            await refreshSavedLinks()
        } catch {
            savedLinks = snapshotActive
            archivedSavedLinks = snapshotArchived
            errorMessage = "Couldn't move this link back to Read Later. \(error.localizedDescription)"
        }
    }

    func delete(_ save: MergedLatrSave) async {
        let mutationViewerDID = viewerDID
        let mutationIdentity = ReaderSessionIdentity(session: authService.session, loginIdentity: authService.loginIdentity)
        defer {
            if let mutationViewerDID, ownsSavedLinkRequest(mutationIdentity) {
                persistSavedLinksSnapshot(viewerDID: mutationViewerDID)
            }
        }
        let snapshotActive = savedLinks
        let snapshotArchived = archivedSavedLinks
        applyOptimisticLatrDelete(save)
        if selectedSavedLink?.id == save.id {
            selectedSavedLink = nil
        }
        do {
            try await latrGateway.delete(bookmarkURI: save.itemRkey)
            await refreshSavedLinks()
        } catch {
            savedLinks = snapshotActive
            archivedSavedLinks = snapshotArchived
            errorMessage = "Couldn't delete this saved link. \(error.localizedDescription)"
        }
    }

    func replaceTags(on save: MergedLatrSave, with tags: [String]) async {
        let mutationViewerDID = viewerDID
        let mutationIdentity = ReaderSessionIdentity(session: authService.session, loginIdentity: authService.loginIdentity)
        defer {
            if let mutationViewerDID, ownsSavedLinkRequest(mutationIdentity) {
                persistSavedLinksSnapshot(viewerDID: mutationViewerDID)
            }
        }
        let snapshotActive = savedLinks
        let snapshotArchived = archivedSavedLinks
        let snapshotSelected = selectedSavedLink
        replaceSavedLink(save.withTags(tags))
        do {
            let updated = try await latrGateway.setTags(
                bookmarkURI: save.itemRkey,
                tags: tags
            )
            replaceSavedLink(updated)
            if let preview = savedPreviewCache.metadata(for: updated.id) {
                applySavedPreview(preview, to: updated.id)
            }
        } catch {
            savedLinks = snapshotActive
            archivedSavedLinks = snapshotArchived
            selectedSavedLink = snapshotSelected
            errorMessage = "Couldn't update tags. \(error.localizedDescription)"
        }
    }

    func clearTags(on save: MergedLatrSave) async {
        await replaceTags(on: save, with: [])
    }

    func renameSavedTag(_ tag: String, replacement: String) async {
        savedTagMutationProgress = SavedTagMutationProgress(
            tag: tag,
            action: .rename(replacement: replacement)
        )
        await resumeSavedTagMutation()
    }

    func deleteSavedTag(_ tag: String) async {
        savedTagMutationProgress = SavedTagMutationProgress(tag: tag, action: .delete)
        await resumeSavedTagMutation()
    }

    func resumeSavedTagMutation() async {
        guard var progress = savedTagMutationProgress, !isMutatingSavedTags else { return }
        isMutatingSavedTags = true
        progress.errorMessage = nil
        savedTagMutationProgress = progress
        defer { isMutatingSavedTags = false }

        do {
            repeat {
                let batchCursor = progress.cursor
                let page: LatrTagMutationResult
                switch progress.action {
                case .rename(let replacement):
                    page = try await latrGateway.renameTag(
                        progress.tag,
                        replacement: replacement,
                        cursor: progress.cursor
                    )
                case .delete:
                    page = try await latrGateway.deleteTag(
                        progress.tag,
                        cursor: progress.cursor
                    )
                }
                progress.applyPage(
                    scanned: page.scanned,
                    matched: page.matched,
                    updated: page.updated,
                    cursor: page.cursor
                )
                if !page.ok {
                    // Preserve the last safe cursor when the provider reports a partial batch
                    // without advancing. Retrying tag mutations is idempotent.
                    if progress.cursor == nil { progress.cursor = batchCursor }
                    progress.errorMessage = "The last batch completed only partially. Resume to continue from the last safe cursor."
                    savedTagMutationProgress = progress
                    return
                }
                savedTagMutationProgress = progress
                await Task.yield()
            } while progress.cursor != nil

            if selectedSavedTag == progress.tag {
                switch progress.action {
                case .rename(let replacement): selectSavedTag(replacement)
                case .delete: selectSavedTag(nil)
                }
            }
            await refreshSavedLinks()
        } catch {
            progress.errorMessage = error.localizedDescription
            savedTagMutationProgress = progress
        }
    }

    func dismissSavedTagMutationProgress() {
        guard !isMutatingSavedTags else { return }
        savedTagMutationProgress = nil
    }

    func savedLinkSocialEntry(for save: MergedLatrSave) async -> EntryDetail? {
        if let originalEntryId = SavedLinkSocialTarget.originalEntryId(from: save) {
            if let cached = try? readerCacheCoordinator?.entryDetail(originalEntryId) {
                return cached
            }
            if let detail = try? await gateway.fetchAppViewEntryDetail(entryId: originalEntryId) {
                return detail
            }
            if let detail = try? await publicationsService.entryDetail(entryId: originalEntryId) {
                return detail
            }
        }
        return SavedLinkSocialTarget.fallbackEntryDetail(from: save)
    }

    func quoteEntry(_ entry: EntryDetail, text: String) async throws {
        try await publicationsService.createQuote(text: text, entry: entry)
    }

    func replyToEntry(_ entry: EntryDetail, text: String) async throws {
        try await publicationsService.createReply(text: text, entry: entry)
    }

    func likeEntry(_ entry: EntryDetail) async {
        let loadingKey = "like:\(entry.entryId)"
        guard articleSocialStateLoadingKeys.insert(loadingKey).inserted else { return }
        defer { articleSocialStateLoadingKeys.remove(loadingKey) }
        do {
            if let recordURI = likeRecordURIByEntryID[entry.entryId] {
                try await publicationsService.deleteLike(recordURI: recordURI)
                likeRecordURIByEntryID.removeValue(forKey: entry.entryId)
            } else {
                likeRecordURIByEntryID[entry.entryId] = try await publicationsService.createLike(entry: entry)
            }
        } catch {
            errorMessage = "Couldn't update your like. \(error.localizedDescription)"
        }
    }

    func repostEntry(_ entry: EntryDetail) async {
        let loadingKey = "repost:\(entry.entryId)"
        guard articleSocialStateLoadingKeys.insert(loadingKey).inserted else { return }
        defer { articleSocialStateLoadingKeys.remove(loadingKey) }
        do {
            if let recordURI = repostRecordURIByEntryID[entry.entryId] {
                try await publicationsService.deleteRepost(recordURI: recordURI)
                repostRecordURIByEntryID.removeValue(forKey: entry.entryId)
            } else {
                repostRecordURIByEntryID[entry.entryId] = try await publicationsService.createRepost(entry: entry)
            }
        } catch {
            errorMessage = "Couldn't update your repost. \(error.localizedDescription)"
        }
    }

    func isEntryLiked(_ entry: EntryDetail) -> Bool {
        likeRecordURIByEntryID[entry.entryId] != nil
    }

    func isEntryReposted(_ entry: EntryDetail) -> Bool {
        repostRecordURIByEntryID[entry.entryId] != nil
    }

    let socialEmbedViewerState = SocialEmbedViewerState()

    var socialEmbedContextID: UUID { articleSocialStateContextID }

    func socialArticleEmbed(url: URL, viewer: String) async throws -> StandardSiteSocialEmbed? {
        try await gateway.standardSiteArticleEmbed(url: url, expectedViewer: viewer)
    }

    func isStandardSiteRecommended(_ entry: EntryDetail) -> Bool {
        guard let documentURI = entry.standardSiteDocumentURI else { return false }
        return recommendedStandardSiteDocumentURIs.contains(documentURI)
    }

    func isArticleSocialStateLoading(for entry: EntryDetail) -> Bool {
        articleSocialLoadingKeys(for: entry).contains { articleSocialStateLoadingKeys.contains($0) }
    }

    func loadArticleSocialState(for entry: EntryDetail) async {
        let loadingKeys = articleSocialLoadingKeys(for: entry)
        let contextID = articleSocialStateContextID
        let viewer = viewerDID
        guard !Task.isCancelled, viewer != nil, !loadingKeys.isEmpty,
              loadingKeys.allSatisfy({ !articleSocialStateLoadingKeys.contains($0) })
        else { return }
        articleSocialStateLoadingKeys.formUnion(loadingKeys)
        defer {
            // An obsolete account task must not release a replacement request's keys.
            if articleSocialStateContextID == contextID {
                articleSocialStateLoadingKeys.subtract(loadingKeys)
            }
        }
        func isCurrent() -> Bool {
            !Task.isCancelled && articleSocialStateContextID == contextID && viewerDID == viewer
        }

        if let documentURI = entry.standardSiteDocumentURI {
            do {
                let records = try await pds.listStandardSiteRecommendations()
                guard isCurrent() else { return }
                if records.contains(where: { $0.value.document == documentURI }) {
                    recommendedStandardSiteDocumentURIs.insert(documentURI)
                } else {
                    recommendedStandardSiteDocumentURIs.remove(documentURI)
                }
            } catch {
                guard isCurrent(), !Self.isArticleSocialCancellation(error) else { return }
                errorMessage = "Couldn't load your recommendation. \(error.localizedDescription)"
            }
        }

        if let postURI = entry.bskyPostUri {
            do {
                let viewer = try await publicationsService.viewerState(for: postURI)
                guard isCurrent() else { return }
                if let like = viewer?.like {
                    likeRecordURIByEntryID[entry.entryId] = like
                } else {
                    likeRecordURIByEntryID.removeValue(forKey: entry.entryId)
                }
                if let repost = viewer?.repost {
                    repostRecordURIByEntryID[entry.entryId] = repost
                } else {
                    repostRecordURIByEntryID.removeValue(forKey: entry.entryId)
                }
            } catch {
                guard isCurrent(), !Self.isArticleSocialCancellation(error) else { return }
                errorMessage = "Couldn't load your article reactions. \(error.localizedDescription)"
            }
        }
    }

    func toggleStandardSiteRecommendation(for entry: EntryDetail) async {
        defer { socialEmbedViewerState.invalidate() }
        guard let documentURI = entry.standardSiteDocumentURI else { return }
        let loadingKey = "recommend:\(documentURI)"
        guard articleSocialStateLoadingKeys.insert(loadingKey).inserted else { return }
        defer { articleSocialStateLoadingKeys.remove(loadingKey) }
        do {
            let isRecommended = try await pds.toggleStandardSiteRecommendation(
                documentURI: documentURI
            )
            if isRecommended {
                recommendedStandardSiteDocumentURIs.insert(documentURI)
            } else {
                recommendedStandardSiteDocumentURIs.remove(documentURI)
            }
        } catch {
            errorMessage = "Couldn't update your recommendation. \(error.localizedDescription)"
        }
    }

    private static func isArticleSocialCancellation(_ error: Error) -> Bool {
        if error is CancellationError { return true }
        let error = error as NSError
        return error.domain == NSURLErrorDomain && error.code == NSURLErrorCancelled
    }

    private func articleSocialLoadingKeys(for entry: EntryDetail) -> Set<String> {
        var keys = Set<String>()
        if let documentURI = entry.standardSiteDocumentURI {
            keys.insert("recommend:\(documentURI)")
        }
        if entry.bskyPostUri != nil {
            keys.insert("like:\(entry.entryId)")
            keys.insert("repost:\(entry.entryId)")
        }
        return keys
    }

    func replyToCurrentEntry(text: String) async {
        guard let selectedEntry else { return }
        do {
            try await publicationsService.createReply(text: text, entry: selectedEntry)
        } catch {
            errorMessage = "Couldn't post your reply. \(error.localizedDescription)"
        }
    }

    func quoteCurrentEntry(text: String) async {
        guard let selectedEntry else { return }
        do {
            try await publicationsService.createQuote(text: text, entry: selectedEntry)
        } catch {
            errorMessage = "Couldn't post your quote. \(error.localizedDescription)"
        }
    }

    func likeCurrentEntry() async {
        guard let selectedEntry else { return }
        await likeEntry(selectedEntry)
    }

    func repostCurrentEntry() async {
        guard let selectedEntry else { return }
        await repostEntry(selectedEntry)
    }

    private func publicationsAffected(by scope: ReaderMarkReadScope) -> [DiscoveredPublication] {
        switch scope {
        case .allLists:
            publicationsForAllListsBulkRead()
        case .list(let source):
            publicationsForBulkRead(list: source)
        case .folder(let folderRkey):
            gatewayFolderMap[folderRkey] ?? []
        case .publication(let publicationId):
            gatewayAllPublicationRows.filter { $0.publicationId == publicationId }
        case .entry, .unavailable:
            []
        }
    }

    private func clearUnreadCounts(for publications: [DiscoveredPublication]) {
        guard !publications.isEmpty else { return }
        markUnreadCountsOptimistic()
        for publication in publications {
            PublicationUnreadCountLookup.remove(
                for: publication.publicationId,
                from: &unreadCountsByPublicationId
            )
        }
        refreshSidebarUnreadSumCaches()
    }

    private func gatewayMarkAllReadScopes(for scope: ReaderMarkReadScope) -> [GatewayMarkAllReadScopeDTO] {
        switch scope {
        case .allLists:
            [.subscribed, .following]
        case .list(.subscribed):
            [.subscribed]
        case .list(.following):
            [.following]
        case .list(.readLater), .list(.archive):
            []
        case .folder(let folderRkey):
            [.folder(folderRkey: folderRkey)]
        case .publication(let publicationId):
            [.publication(publicationId: publicationId)]
        case .entry, .unavailable:
            []
        }
    }
}
