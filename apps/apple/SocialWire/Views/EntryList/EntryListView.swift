import SwiftUI
#if os(iOS)
import UIKit
#endif

struct EntryListView: View {
    @Environment(SocialWireAppModel.self) private var appModel
    @Environment(\.openURL) private var openURL

    private var positionScope: FeedPositionScope? {
        guard appModel.selectedPublication == nil else { return nil }
        return FeedPositionScope(viewer: appModel.viewerDID, selection: appModel.feedSelection, filter: appModel.readerFilter)
    }

    var onEntryOpened: (() -> Void)? = nil

    @State private var refreshFeedback = 0
    @State private var saveFeedback = 0
    @State private var entryPendingTaggedSave: EntryListItem?

    var body: some View {
        let visibleEntries = appModel.filteredEntries
        EntryListStateView(
            isEmpty: visibleEntries.isEmpty,
            isLoading: appModel.isLoadingEntries || appModel.sidebarFetching,
            hasSelectedFeed: appModel.hasSelectedArticleFeed,
            isUnreadFilter: appModel.readerFilter == .unread,
            positionScope: positionScope,
            notice: nil,
            entries: visibleEntries,
            readAtByEntryId: appModel.readAtByEntryId,
            showsReadState: appModel.readerListSource.supportsReadState,
            isLoadingMore: appModel.isLoadingMoreEntries,
            isSembleReadLaterEnabled: appModel.isSembleReadLaterEnabled,
            onOpen: openEntryFromRow,
            onOpenWebsite: openWebsite,
            onOpenInReader: openInNativeReader,
            onSave: save,
            onSaveWithMetadata: { entryPendingTaggedSave = $0 },
            onToggleRead: toggleRead,
            onLastEntryAppear: loadMore,
            onEmptyAction: emptyStateAction
        )
        .refreshable {
            await refresh()
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if appModel.feedRefreshProgress != nil || appModel.feedRefreshStatus != nil {
                FeedRefreshStatusBar()
                    .background(.bar)
            }
        }
        .sensoryFeedback(.impact(flexibility: .soft), trigger: refreshFeedback)
        .sensoryFeedback(.success, trigger: saveFeedback)
        .sheet(item: $entryPendingTaggedSave) { entry in
            taggedSaveSheet(entry)
        }
    }

    private func refresh() async {
        await appModel.pullToRefreshSelectedArticleFeed()
        refreshFeedback += 1
    }

    private func emptyStateAction() {
        Task {
            if appModel.readerFilter == .unread {
                await appModel.applyReaderFilter(.all)
            } else {
                await refresh()
            }
        }
    }

    private func openEntryFromRow(_ entry: EntryListItem) {
        Task { await openEntry(entry) }
    }

    private func openWebsite(_ entry: EntryListItem) {
        guard let websiteURL = entry.originalWebsiteURL else { return }
        Task {
            await appModel.recordExternalEntryOpen(entry)
            openURL(websiteURL)
        }
    }

    private func openInNativeReader(_ entry: EntryListItem) {
        Task { await openEntry(entry, rssModeOverride: .reader) }
    }

    private func save(_ entry: EntryListItem) {
        saveFeedback += 1
        Task {
            await appModel.saveEntry(
                entryId: entry.entryId,
                url: entry.originalUrl.flatMap(URL.init(string:)),
                title: entry.title,
                excerpt: entry.summary
            )
        }
    }

    private func toggleRead(_ entry: EntryListItem) {
        Task { await appModel.toggleRead(entry) }
    }

    private func loadMore(_ entry: EntryListItem) {
        Task {
            await appModel.loadMoreSelectedFeedIfNeeded(triggeredByEntryId: entry.entryId)
        }
    }

    @ViewBuilder
    private func taggedSaveSheet(_ entry: EntryListItem) -> some View {
        if appModel.isSembleReadLaterEnabled {
            SembleNoteEditorSheet { note in
                saveFeedback += 1
                await appModel.saveEntry(
                    entryId: entry.entryId,
                    url: entry.originalUrl.flatMap(URL.init(string:)),
                    title: entry.title,
                    excerpt: entry.summary,
                    note: note
                )
            }
        } else {
            SavedTagEditorSheet(
                title: "Save With Tags",
                initialTags: [],
                suggestions: appModel.currentSavedTagCounts.map(\.tag)
            ) { tags in
                saveFeedback += 1
                await appModel.saveEntry(
                    entryId: entry.entryId,
                    url: entry.originalUrl.flatMap(URL.init(string:)),
                    title: entry.title,
                    excerpt: entry.summary,
                    tags: tags
                )
            }
        }
    }

    private func openEntry(
        _ entry: EntryListItem,
        rssModeOverride: ArticleOpenMode? = nil
    ) async {
        let rssMode = rssModeOverride ?? appModel.feedPreferences.articleOpenMode
        var target = EntryOpenTargetResolver.resolve(
            entryId: entry.entryId,
            originalURL: entry.originalUrl,
            rssArticleOpenMode: rssMode
        )

        if target == nil {
            await appModel.selectEntry(entry)
            target = EntryOpenTargetResolver.resolve(
                entryId: entry.entryId,
                originalURL: appModel.selectedEntry?.originalUrl,
                rssArticleOpenMode: rssMode
            )
        }

        switch target {
        case .external(let websiteURL):
            await appModel.recordExternalEntryOpen(entry)
            openURL(websiteURL)
        case .nativeRSS:
            if appModel.selectedEntry?.entryId != entry.entryId {
                await appModel.selectEntry(entry)
            }
            guard appModel.selectedEntry?.entryId == entry.entryId else { return }
            onEntryOpened?()
        case nil:
            appModel.errorMessage = "Couldn't Find A Link For This Article."
        }
    }
}

private struct EntryListStateView: View {
    let isEmpty: Bool
    let isLoading: Bool
    let hasSelectedFeed: Bool
    let isUnreadFilter: Bool
    let positionScope: FeedPositionScope?
    let notice: String?
    let entries: [EntryListItem]
    let readAtByEntryId: [String: Date]
    let showsReadState: Bool
    let isLoadingMore: Bool
    let isSembleReadLaterEnabled: Bool
    let onOpen: (EntryListItem) -> Void
    let onOpenWebsite: (EntryListItem) -> Void
    let onOpenInReader: (EntryListItem) -> Void
    let onSave: (EntryListItem) -> Void
    let onSaveWithMetadata: (EntryListItem) -> Void
    let onToggleRead: (EntryListItem) -> Void
    let onLastEntryAppear: (EntryListItem) -> Void
    let onEmptyAction: () -> Void

    var body: some View {
        Group {
            if isEmpty, hasSelectedFeed, isLoading {
                ReaderFeedLoadingView()
            } else if isEmpty {
                ReaderFeedEmptyStateView(isUnreadFilter: isUnreadFilter, action: onEmptyAction)
            } else {
                EntryListScrollContent(
                    positionScope: positionScope,
                    notice: notice,
                    entries: entries,
                    readAtByEntryId: readAtByEntryId,
                    showsReadState: showsReadState,
                    isLoadingMore: isLoadingMore,
                    isSembleReadLaterEnabled: isSembleReadLaterEnabled,
                    onOpen: onOpen,
                    onOpenWebsite: onOpenWebsite,
                    onOpenInReader: onOpenInReader,
                    onSave: onSave,
                    onSaveWithMetadata: onSaveWithMetadata,
                    onToggleRead: onToggleRead,
                    onLastEntryAppear: onLastEntryAppear
                )
                .id(positionScope)
            }
        }
    }
}

private struct EntryListScrollContent: View {
    @Environment(SocialWireAppModel.self) private var appModel
    @Environment(\.scenePhase) private var scenePhase
    @State private var topVisibleID: String?
    @State private var resumeAnchor: FeedPosition?
    @State private var pendingAnchor: FeedPosition?
    @State private var userScrolling = false
    @State private var isJumping = false
    @State private var scheduledSave: Task<Void, Never>?
    @State private var jumpMessage: String?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass

    let positionScope: FeedPositionScope?
    let notice: String?
    let entries: [EntryListItem]
    let readAtByEntryId: [String: Date]
    let showsReadState: Bool
    let isLoadingMore: Bool
    let isSembleReadLaterEnabled: Bool
    let onOpen: (EntryListItem) -> Void
    let onOpenWebsite: (EntryListItem) -> Void
    let onOpenInReader: (EntryListItem) -> Void
    let onSave: (EntryListItem) -> Void
    let onSaveWithMetadata: (EntryListItem) -> Void
    let onToggleRead: (EntryListItem) -> Void
    let onLastEntryAppear: (EntryListItem) -> Void

    var body: some View {
        ScrollViewReader { proxy in
            feedContent
                .onPreferenceChange(TopFeedRow.self) { row in
                    guard topVisibleID != row?.id else { return }
                    topVisibleID = row?.id
                    if userScrolling { capturePosition() }
                }
                .onScrollPhaseChange { _, phase in
                    if phase == .interacting { userScrolling = true }
                    if phase == .idle, userScrolling {
                        capturePosition()
                        userScrolling = false
                    }
                }
                .safeAreaInset(edge: .top) {
                    if let anchor = resumeAnchor, anchor.entryId != entries.first?.entryId {
                        Button("Resume Where You Left Off", systemImage: "arrow.turn.down.right") {
                            isJumping = true
                        }
                        .disabled(isJumping)
                        .buttonStyle(.bordered)
                    }
                }
                .task { await restorePosition() }
                .task(id: isJumping) {
                    if isJumping, let anchor = resumeAnchor { await jump(to: anchor, using: proxy) }
                }
                .onChange(of: scenePhase) { _, phase in
                    if phase != .active { flushPosition() }
                }
                .onDisappear { flushPosition() }
                .alert("Feed Position", isPresented: Binding(
                    get: { jumpMessage != nil }, set: { if !$0 { jumpMessage = nil } }
                )) { Button("OK") { jumpMessage = nil } } message: { Text(jumpMessage ?? "") }
        }
    }

    private var feedContent: some View {
        ArticleListLayout(notice: notice, spacing: sectionSpacing) {
            if usesEditorialLayout {
                ForEach(ArticleFeedRhythm.sections(for: entries)) { section in
                    rhythmSection(section)
                        .id(section.id)
                }
            } else {
                ForEach(entries) { entry in
                    card(for: entry, style: .row)
                }
            }

            if isLoadingMore {
                ProgressView()
                    .frame(maxWidth: .infinity)
            }
        }
    }

    private func restorePosition() async {
        guard let scope = positionScope else { return }
        resumeAnchor = scope.load()
        guard let client = try? await appModel.xrpc.personalSpaceClient(),
              client.did == scope.viewer else { return }
        let remote = try? await client.feedPosition(for: scope)
        guard !Task.isCancelled, appModel.viewerDID == scope.viewer else { return }
        if let remote, remote.isNewer(than: scope.load()) {
            scope.store(remote)
            if pendingAnchor == nil { resumeAnchor = remote }
        } else if let local = scope.load(), local.isNewer(than: remote) {
            try? await client.saveFeedPosition(local, for: scope)
        }
    }

    private func capturePosition() {
        guard let scope = positionScope, appModel.viewerDID == scope.viewer,
              let entry = entries.first(where: { $0.entryId == topVisibleID }) else { return }
        savePosition(entry, scope: scope)
    }

    private func savePosition(_ entry: EntryListItem, scope: FeedPositionScope) {
        guard DateFormatters.date(from: entry.publishedAt) != nil,
              scope.load()?.entryId != entry.entryId else { return }
        let anchor = FeedPosition(entryId: entry.entryId, publishedAt: entry.publishedAt, updatedAt: DateFormatters.string())
        scope.store(anchor)
        pendingAnchor = anchor
        scheduledSave?.cancel()
        scheduledSave = Task {
            do { try await Task.sleep(for: .seconds(7)) } catch { return }
            await syncPosition(anchor, scope: scope)
        }
    }

    private func flushPosition() {
        if userScrolling { capturePosition() }
        scheduledSave?.cancel()
        guard let anchor = pendingAnchor, let scope = positionScope else { return }
        Task { await syncPosition(anchor, scope: scope) }
    }

    private func syncPosition(_ anchor: FeedPosition, scope: FeedPositionScope) async {
        guard appModel.viewerDID == scope.viewer, let client = try? await appModel.xrpc.personalSpaceClient(),
              client.did == scope.viewer else { return }
        do {
            try await client.saveFeedPosition(anchor, for: scope)
            if pendingAnchor == anchor { pendingAnchor = nil }
        } catch { /* The next visit reconciles the local checkpoint. */ }
    }

    private func jump(to anchor: FeedPosition, using proxy: ScrollViewProxy) async {
        guard let scope = positionScope else { return }
        defer { isJumping = false }
        for page in 0...5 {
            guard !Task.isCancelled, appModel.selectedPublication == nil,
                  FeedPositionScope(viewer: appModel.viewerDID, selection: appModel.feedSelection,
                                    filter: appModel.readerFilter) == scope else { return }
            let target = appModel.filteredEntries.first { $0.entryId == anchor.entryId }
            if let target {
                await show(target, scope: scope, using: proxy)
                return
            }
            guard page < 5, appModel.canLoadMoreEntries, !appModel.isLoadingMoreEntries,
                  let last = appModel.entries.last else { break }
            await appModel.loadMoreSelectedFeedIfNeeded(triggeredByEntryId: last.entryId)
            if last.entryId == appModel.entries.last?.entryId { break }
        }
        guard !Task.isCancelled, appModel.selectedPublication == nil,
              FeedPositionScope(viewer: appModel.viewerDID, selection: appModel.feedSelection,
                                filter: appModel.readerFilter) == scope else { return }
        if let approximate = anchor.nearbyEntry(in: appModel.filteredEntries) {
            await show(approximate, scope: scope, using: proxy)
        } else {
            jumpMessage = "Your saved article could not be found in the available pages."
        }
    }

    private func show(_ entry: EntryListItem, scope: FeedPositionScope, using proxy: ScrollViewProxy) async {
        // Materialize the editorial band before targeting a nested grid card.
        if usesEditorialLayout,
           let band = ArticleFeedRhythm.sections(for: appModel.filteredEntries).first(where: {
               $0.items.contains { $0.entryId == entry.entryId }
           }) {
            proxy.scrollTo(band.id, anchor: .top)
        }
        await Task.yield()
        guard !Task.isCancelled else { return }
        proxy.scrollTo(entry.entryId, anchor: .top)
        savePosition(entry, scope: scope)
        resumeAnchor = nil
    }

    private var sectionSpacing: CGFloat {
        #if os(macOS)
        24
        #else
        16
        #endif
    }

    private var usesEditorialLayout: Bool {
        #if os(macOS)
        true
        #elseif os(iOS)
        horizontalSizeClass == .regular
        #else
        false
        #endif
    }

    @ViewBuilder
    private func rhythmSection(_ section: ArticleFeedSection<EntryListItem>) -> some View {
        switch section.style {
        case .lead:
            ForEach(section.items) { card(for: $0, style: .lead) }
        case .grid:
            // At accessibility sizes a card needs the whole measure, so demand a
            // minimum width the band can never fit twice.
            EditorialCardLayout(
                spacing: 18,
                minimumCardWidth: dynamicTypeSize.isAccessibilitySize
                    ? ArticleReadingWidth.feed
                    : 300
            ) {
                ForEach(section.items) { card(for: $0, style: .grid) }
            }
        case .row:
            VStack(alignment: .leading, spacing: 12) {
                ForEach(section.items) { card(for: $0, style: .row) }
            }
        }
    }
    private func card(for entry: EntryListItem, style: ArticleFeedCardStyle) -> some View {
        EntryListCard(
            entry: entry,
            isRead: readAtByEntryId[entry.entryId] != nil,
            showsReadState: showsReadState,
            metadataSaveTitle: isSembleReadLaterEnabled ? "Save With Note" : "Save With Tags",
            metadataSaveSystemImage: isSembleReadLaterEnabled ? "note.text.badge.plus" : "tag",
            style: style,
            onOpen: { onOpen(entry) },
            onOpenWebsite: entry.originalWebsiteURL == nil ? nil : { onOpenWebsite(entry) },
            onOpenInReader: entry.originalWebsiteURL != nil && EntryOpenTargetResolver.isRSSEntry(entry.entryId)
                ? { onOpenInReader(entry) }
                : nil,
            onSave: { onSave(entry) },
            onSaveWithMetadata: { onSaveWithMetadata(entry) },
            onToggleRead: { onToggleRead(entry) },
            onAppear: {
                guard entry.entryId == entries.last?.entryId else { return }
                onLastEntryAppear(entry)
            }
        )
        .id(entry.entryId)
        .background {
            if positionScope != nil {
                GeometryReader { geometry in
                    let frame = geometry.frame(in: .scrollView)
                    Color.clear.preference(
                        key: TopFeedRow.self,
                        value: frame.maxY > 0 ? TopFeedRow.Row(id: entry.entryId, y: frame.minY, x: frame.minX) : nil
                    )
                }
            }
        }
    }
}

/// Reduce the current layout on each scroll. Lazy rows removed outside the viewport
/// stop contributing automatically, including after a jump over several screens.
private enum TopFeedRow: PreferenceKey {
    struct Row: Equatable {
        let id: String
        let y: CGFloat
        let x: CGFloat
    }

    static let defaultValue: Row? = nil

    static func reduce(value: inout Row?, nextValue: () -> Row?) {
        guard let next = nextValue() else { return }
        if let current = value, (current.y, current.x) <= (next.y, next.x) { return }
        value = next
    }
}
