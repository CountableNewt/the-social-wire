import SwiftUI

/// Native Apple tabs adapt to a sidebar while each section retains its feed selection.
struct NewsShellView: View {
    @Environment(SocialWireAppModel.self) private var appModel
    @SceneStorage("the-social-wire.news-window-id.v1") private var windowID = UUID().uuidString
    @State private var sceneModel = NewsSceneModel()
    @State private var selectedSlot = NewsTabSlot.subscribed
    @State private var selectedSection = NewsRootSection.feeds
    @State private var sectionSelections: [NewsRootSection: NewsTabSlot] = [
        .readLater: .readLater,
        .feeds: .subscribed,
        .lists: .standardList("")
    ]
    @State private var slotFeeds: [NewsPrimaryFeed] = []
    @State private var isTabConfigurationLoaded = false
    @State private var isProfilePresented = false
    @State private var isAppSettingsPresented = false
    @State private var isPodcastPlayerPresented = false
    @AppStorage(NativeTabLayout.storageKey) private var nativeTabLayoutData = Data()
#if os(iOS)
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
#endif
    @Environment(\.scenePhase) private var scenePhase
    /// One viewer's podcast library; playback continues while other tabs are open.
    @State private var podcastLibrary: PodcastLibraryModel?
    private var availableTabs: [NewsTab] {
        NewsTab.available
    }

    private var activeNewsTab: NewsTab {
        selectedSlot.savedListSource != nil
            ? .saved
            : activePrimaryFeed?.newsTab ?? sceneModel.selectedTab
    }

    private var activePrimaryFeed: NewsPrimaryFeed? {
        selectedSlot.primaryFeed
    }

    private var navigableFeeds: [NewsPrimaryFeed] {
        let available = appModel.visiblePrimaryTabFeedChoices
        return slotFeeds + available.filter { !slotFeeds.contains($0) }
    }

    private var feedDestinations: [NewsPrimaryFeed] {
        [.subscribed, .following].filter(isVisibleInSettings)
    }

    private func isVisibleInSettings(_ feed: NewsPrimaryFeed) -> Bool {
        switch feed {
        case .subscribed:
            appModel.feedPreferences.visibleFeeds.contains(.subscribed)
        case .following:
            appModel.feedPreferences.visibleFeeds.contains(.following)
        }
    }

    /// LatrKit owns the archive; the Semble connector has no archived bucket to show.
    private var showsArchiveTab: Bool {
        !appModel.isSembleReadLaterEnabled
            && appModel.visibleReaderListSources.contains(.archive)
    }

    var body: some View {
        Group {
            if !isTabConfigurationLoaded {
                ProgressView()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                feedTabs
            }
        }
        .safeAreaInset(edge: .bottom) {
            if selectedSection != .podcasts, let library = currentPodcastLibrary() {
                PodcastNowPlayingBar(player: library.player) {
                    if visibleRootSections.contains(.podcasts) {
                        selectedSection = .podcasts
                    } else {
                        isPodcastPlayerPresented = true
                    }
                }
            }
        }
        .task(bootstrap)
        .task(id: SocialActivityRefreshKey(viewerDID: appModel.viewerDID, isActive: scenePhase == .active, proxy: appModel.socialProxy)) {
            await refreshSocialActivityWhileActive()
        }
        .onChange(of: selectedSlot, selectedSlotChanged)
        .onChange(of: selectedSection, selectedSectionChanged)
        .onChange(of: appModel.viewerDID, viewerDidChange)
        .onChange(of: appModel.primaryTabFeeds, primaryTabFeedsChanged)
        .onChange(of: appModel.feedPreferences) { _, _ in
            appModel.loadPrimaryTabPreferences()
            reconcileVisibleSelection()
        }
        .onChange(of: appModel.visiblePrimaryTabFeedChoices) { _, _ in
            appModel.loadPrimaryTabPreferences()
            reconcileVisibleSelection()
        }
        .onChange(of: appModel.feedSelection) { _, selection in
            if case .folder = selection { showSelectedLibraryScope() }
        }
        .onChange(of: showsArchiveTab) { _, showsArchive in
            if !showsArchive, selectedSlot == .archive { selectedSlot = .readLater }
        }
        .onChange(of: availableTabs, availableTabsChanged)
        .onChange(of: sceneModel.selectedTab, sceneTabChanged)
        .onChange(of: appModel.readerListSource, readerListSourceChanged)
        .onChange(of: appModel.selectedSidebar, sidebarSelectionChanged)
        .onChange(of: appModel.pendingKeyboardSection) { _, requested in
            guard let requested else { return }
            if visibleRootSections.contains(requested) { selectedSection = requested }
            appModel.pendingKeyboardSection = nil
        }
        .sheet(isPresented: $isProfilePresented) {
            if let environment = appModel.currentSocialEnvironment() {
#if os(macOS)
                NavigationStack {
                    ProfileView()
                }
                .environment(environment)
                .frame(minWidth: 540, idealWidth: 660, minHeight: 500, idealHeight: 680)
#else
                CurrentProfileView()
                    .socialEnvironment(environment)
#endif
            }
        }
        .sheet(isPresented: $isPodcastPlayerPresented) {
            if let library = currentPodcastLibrary(), let episode = library.player.episode {
                NavigationStack {
                    PodcastEpisodeDetailView(
                        library: library, episode: episode, show: library.shows[episode.showId],
                        showTitle: library.player.showTitle ?? ""
                    )
                    .toolbar {
                        ToolbarItem(placement: .confirmationAction) {
                            Button("Done") { isPodcastPlayerPresented = false }
                        }
                    }
                }
            }
        }
        .sheet(isPresented: $isAppSettingsPresented) {
            NavigationStack { SettingsView() }
        }
        .sheet(isPresented: Binding(
            get: { appModel.isGlobalPostComposerPresented },
            set: { appModel.isGlobalPostComposerPresented = $0 }
        )) {
            if let environment = appModel.currentSocialEnvironment() {
                PostComposerView {
                    Task { await environment.feeds.timeline(for: .home).refresh() }
                }
                .socialEnvironment(environment)
            }
        }
    }

    private var feedTabs: some View {
        feedTabsContent
            .tabViewStyle(.sidebarAdaptable)
#if os(iOS)
            // iPhone can't morph between tab bar and sidebar, so pick the representation from
            // the size class: a regular-width iPhone scene (the iPhone Duo inner display) gets
            // the sidebar, compact keeps the tab bar. iPadOS ignores this and stays adaptable.
            .defaultTabBarPlacement(horizontalSizeClass == .regular ? .sidebar : .tabBar)
#endif
    }

    private var readLaterNavigationItems: [NewsNavigationItem] {
        [NewsNavigationItem(slot: .readLater, title: "Read Later", systemImage: "bookmark")]
            + (showsArchiveTab ? [NewsNavigationItem(slot: .archive, title: "Archive", systemImage: "archivebox")] : [])
    }

    private var standardListNavigationItems: [NewsNavigationItem] {
        appModel.standardReaderLists.lists.map {
            NewsNavigationItem(slot: .standardList($0.uri), title: $0.name, systemImage: "list.bullet")
        }
    }

    @ViewBuilder
    private func destinationContent(
        for slot: NewsTabSlot,
        navigationItems: [NewsNavigationItem],
        selection: Binding<NewsTabSlot>,
        usesSidebarNavigation: Bool = false
    ) -> some View {
        if let source = slot.savedListSource {
            destinationView(
                title: source.rawValue,
                tab: .saved,
                navigationItems: navigationItems,
                selection: selection,
                supportsUnreadFilter: false,
                bulkReadScope: .unavailable,
                usesSidebarNavigation: usesSidebarNavigation
            )
        } else if case .standardList(let uri) = slot,
                  let list = appModel.standardReaderLists.lists.first(where: { $0.uri == uri }) {
            destinationView(
                title: list.name,
                tab: .library,
                navigationItems: navigationItems,
                selection: selection,
                supportsUnreadFilter: false,
                bulkReadScope: .unavailable,
                usesSidebarNavigation: usesSidebarNavigation
            )
        } else if case .topic(let topic) = slot {
#if canImport(Feeds)
            NavigationStack {
                socialContent { environment in
                    ArticleTopicView(topic: topic, environment: environment)
                        .id(topic)
                }
                .navigationTitle(topic.rawValue)
                .toolbar {
                    ToolbarItem(placement: .primaryAction) {
                        NewsFeedPicker(items: navigationItems, selection: selection)
                    }
                }
            }
#endif
        } else if let feed = slot.primaryFeed {
            destinationView(
                title: feed.title,
                tab: feed.newsTab,
                navigationItems: navigationItems,
                selection: selection,
                supportsUnreadFilter: feed == .subscribed || feed == .following,
                bulkReadScope: bulkReadScope(for: feed),
                usesSidebarNavigation: usesSidebarNavigation
            )
        }
    }

    private func destinationView(
        title: String,
        tab: NewsTab,
        navigationItems: [NewsNavigationItem],
        selection: Binding<NewsTabSlot>,
        supportsUnreadFilter: Bool,
        bulkReadScope: ReaderMarkReadScope,
        usesSidebarNavigation: Bool = false
    ) -> some View {
        NewsFeedShellView(
            title: title,
            tab: tab,
            sceneModel: sceneModel,
            isProfilePresented: $isProfilePresented,
            navigationItems: navigationItems,
            selection: selection,
            supportsUnreadFilter: supportsUnreadFilter,
            bulkReadScope: bulkReadScope,
            usesSidebarNavigation: usesSidebarNavigation
        )
    }

    private var visibleRootSections: [NewsRootSection] {
        NativeTabLayout(data: nativeTabLayoutData)
            .visibleSections(available: NativeTabLayout.availableSections)
    }

    private func reconcileRootSection() {
        guard !visibleRootSections.contains(selectedSection), let first = visibleRootSections.first else { return }
        selectedSection = first
    }

    private var feedTabsContent: some View {
        TabView(selection: $selectedSection) {
            ForEach(visibleRootSections) { section in
                Tab(value: section) {
                    rootSectionContent(section)
                } label: {
                    Label { Text(section.title) } icon: { Image(systemName: section.systemImage) }
                }
                .badge(section == .social
                    ? appModel.socialEnvironments.existing(for: appModel.viewerDID)?.services.notificationBadge.unreadCount ?? 0
                    : 0)
            }
        }
        .onChange(of: visibleRootSections) { _, _ in reconcileRootSection() }
    }

    private func usesOverflowNavigation(for section: NewsRootSection) -> Bool {
#if os(iOS)
        horizontalSizeClass == .compact && visibleRootSections.count > 5
            && (visibleRootSections.firstIndex(of: section) ?? 0) >= 4
#else
        false
#endif
    }

    @ViewBuilder
    private func rootSectionContent(_ section: NewsRootSection) -> some View {
        switch section {
        case .readLater:
            sectionPager(.readLater, items: readLaterNavigationItems)
        case .feeds:
            sectionPager(.feeds, items: navigationItems(for: .feeds))
        case .lists:
            listsWorkspace
        case .social:
            socialContent { environment in
                SocialTabView(isProfilePresented: $isProfilePresented)
                    .socialEnvironment(environment)
            }
        case .messages:
            socialContent { environment in
                MessagesTabView(isProfilePresented: $isProfilePresented)
                    .socialEnvironment(environment)
            }
        case .streams:
            MacStreamsView(
                usesOverflowNavigation: usesOverflowNavigation(for: .streams),
                onOpenSettings: { isAppSettingsPresented = true }
            )
                .id(appModel.migrationSessionID)
        case .minis:
            MinisDirectoryView(
                usesOverflowNavigation: usesOverflowNavigation(for: .minis),
                onOpenSettings: { isAppSettingsPresented = true }
            )
                .id(appModel.migrationSessionID)
        case .podcasts:
            if let library = currentPodcastLibrary() {
                PodcastsRootView(
                    library: library,
                    usesOverflowNavigation: usesOverflowNavigation(for: .podcasts),
                    onOpenSettings: { isAppSettingsPresented = true }
                )
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
    }

    @ViewBuilder
    private func socialContent<Content: View>(
        @ViewBuilder content: (SocialEnvironment) -> Content
    ) -> some View {
        if let environment = appModel.currentSocialEnvironment() {
            content(environment).id(ObjectIdentifier(environment))
        } else {
            ProgressView()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    /// Keeps the Social badge and Notifications list current while the app is open, before
    /// the viewer visits Social. Restarts on account changes; stops in the background.
    private func refreshSocialActivityWhileActive() async {
        guard scenePhase == .active, let environment = appModel.currentSocialEnvironment() else { return }
        while !Task.isCancelled {
            await environment.refreshActivity()
            try? await Task.sleep(for: .seconds(30))
        }
    }

    private func currentPodcastLibrary() -> PodcastLibraryModel? {
        guard let library = podcastLibrary, library.viewer == appModel.viewerDID else { return nil }
        return library
    }

    /// Replaces the podcast library, stopping playback, when the account changes so no
    /// listening state crosses accounts.
    private func preparePodcastLibrary() {
        guard SocialWireAPIEnvironment.podcastsEnabled else { return }
        guard podcastLibrary?.viewer != appModel.viewerDID else { return }
        podcastLibrary?.tearDown(removingDownloads: false)
        podcastLibrary = appModel.viewerDID.map {
            PodcastLibraryModel(viewer: $0, gateway: appModel.gateway, xrpc: appModel.xrpc, auth: appModel.authService)
        }
#if DEBUG
        if ProcessInfo.processInfo.arguments.contains("--ui-testing-podcast-grid"),
           appModel.viewerDID == "did:plc:fixture" {
            podcastLibrary?.configureGridFixture()
        }
#endif
    }

    private var listsWorkspace: some View {
        StandardReaderListsWorkspace(isProfilePresented: $isProfilePresented)
            .accessibilityIdentifier("news-tab-content-standardLists")
    }

    private func sectionPager(
        _ section: NewsRootSection,
        items: [NewsNavigationItem],
        usesSidebarNavigation: Bool = false
    ) -> some View {
        let selection = sectionSelectionBinding(for: section)
        return NewsSectionPager(items: items, selection: selection) { slot in
            destinationContent(
                for: slot,
                navigationItems: items,
                selection: selection,
                usesSidebarNavigation: usesSidebarNavigation
            )
        } emptyContent: {
            NavigationStack {
                ContentUnavailableView(
                    section.emptyTitle,
                    systemImage: section.systemImage,
                    description: Text(section.emptyDescription)
                )
                .toolbar {
                    ToolbarItem(placement: .primaryAction) {
                        Button("Profile", systemImage: "person.crop.circle") { isProfilePresented = true }
                    }
                }
            }
        }
    }

    private func sectionSelectionBinding(for section: NewsRootSection) -> Binding<NewsTabSlot> {
        Binding(
            get: {
                let items = navigationItems(for: section)
                if let remembered = sectionSelections[section], items.contains(where: { $0.slot == remembered }) {
                    return remembered
                }
                return items.first?.slot ?? section.fallbackSlot
            },
            set: { slot in
                sectionSelections[section] = slot
                if selectedSection == section {
                    // A publication/folder shares its root slot with the aggregate feed.
                    // Explicitly tapping that shortcut must still return to the full feed.
                    if let source = slot.savedListSource ?? slot.primaryFeed?.readerListSource,
                       appModel.feedSelection != .topLevel(source) {
                        sceneModel.resetPath(for: slot.primaryFeed?.newsTab ?? .saved)
                        appModel.selectReaderListSource(source)
                    }
                    selectedSlot = slot
                }
            }
        )
    }

    private var topicItems: [NewsNavigationItem] {
#if canImport(Feeds)
        ArticleTopic.allCases.map { NewsNavigationItem(slot: .topic($0), title: $0.rawValue, systemImage: $0.symbol) }
#else
        []
#endif
    }

    private func navigationItems(for section: NewsRootSection) -> [NewsNavigationItem] {
        switch section {
        case .readLater:
            readLaterNavigationItems
        case .feeds:
            feedDestinations.map(NewsNavigationItem.init(feed:)) + topicItems
        case .lists:
            standardListNavigationItems
        case .social, .messages, .podcasts:
            []
        case .streams, .minis: []
        }
    }

    private func selectedSectionChanged(_ oldValue: NewsRootSection, _ section: NewsRootSection) {
        guard visibleRootSections.contains(section) else {
            reconcileRootSection()
            return
        }
        defer { rememberDestination() }
        guard section != .lists, section.isReaderSection else { return }
        reconcileSectionSelection(section)
    }

    private func reconcileSectionSelection(_ section: NewsRootSection) {
        let items = navigationItems(for: section)
        guard let slot = sectionSelections[section].flatMap({ remembered in
            items.first(where: { $0.slot == remembered })?.slot
        }) ?? items.first?.slot else { return }
        sectionSelections[section] = slot
        if selectedSection == section, selectedSlot != slot {
            selectedSlot = slot
        }
    }

    private func bootstrap() async {
        guard !isTabConfigurationLoaded else { return }
        sceneModel.configureWindow(identifier: windowID)
        if let viewerDID = appModel.viewerDID,
           let preferences = ReaderFeedPreferencesStorage.load(viewerDid: viewerDID) {
            appModel.feedPreferences = preferences
        }
        appModel.loadPrimaryTabPreferences()
        slotFeeds = appModel.primaryTabFeeds
        sceneModel.updateContext(viewerDID: appModel.viewerDID, availableTabs: availableTabs)

        applyStartupDestination()
        reconcileRootSection()
        isTabConfigurationLoaded = true
        preparePodcastLibrary()
    }

    private func applyStartupDestination() {
        let viewerDID = appModel.viewerDID ?? ""
        let legacyFeed = NewsPrimaryFeedStorage.lastFeed(viewerDID: viewerDID)
        let legacyDestination: NewsStartupDestination = switch legacyFeed {
        case .following: .following
        default: .subscribed
        }
        let remembered = NewsStartupDestination.remembered(viewerDID: viewerDID) ?? legacyDestination
        let preference = NewsStartupDestination.preference(viewerDID: viewerDID)
        let destination = preference.resolved(availableFeeds: appModel.visiblePrimaryTabFeedChoices, remembered: remembered)
        switch destination {
        case .subscribed, .following, .lastUsed:
            let source: ReaderListSource = destination == .following ? .following : .subscribed
            selectedSection = .feeds
            // Last Used retains an already-restored publication or folder in this reader source.
            if preference != .lastUsed || appModel.readerListSource != source {
                appModel.selectReaderListSource(source)
            }
            selectPrimaryFeed(source == .following ? .following : .subscribed)
            sceneModel.resetPath(for: .library)
        case .readLater, .archive:
            let source: ReaderListSource = destination == .archive && showsArchiveTab ? .archive : .readLater
            selectedSection = .readLater
            selectedSlot = source == .archive ? .archive : .readLater
            appModel.selectReaderListSource(source)
            sceneModel.select(.saved, availableTabs: availableTabs)
            sceneModel.resetPath(for: .saved)
        case .lists:
            selectedSection = .lists
            selectedSlot = .standardList("")
            sceneModel.resetPath(for: .library)
        }
    }

    private func rememberDestination() {
        guard isTabConfigurationLoaded, let viewerDID = appModel.viewerDID, selectedSection.isReaderSection else { return }
        if case .topic = selectedSlot { return }
        let destination: NewsStartupDestination
        if selectedSection == .lists { destination = .lists }
        else if selectedSlot == .archive { destination = .archive }
        else if selectedSlot.savedListSource != nil { destination = .readLater }
        else if selectedSlot == .following { destination = .following }
        else { destination = .subscribed }
        destination.remember(viewerDID: viewerDID)
    }

    private func selectedSlotChanged(_ oldValue: NewsTabSlot, _ slot: NewsTabSlot) {
        defer { rememberDestination() }
        if let section = rootSection(for: slot) {
            sectionSelections[section] = slot
            if selectedSection != section {
                selectedSection = section
            }
        }
        if let source = slot.savedListSource {
            // Read Later and Archive are separate tabs now, so each owns its own source.
            sceneModel.prepareForReaderSourceChange(from: appModel.readerListSource, to: source)
            appModel.selectReaderListSource(source)
            sceneModel.select(.saved, availableTabs: availableTabs)
        } else if case let .standardList(uri) = slot,
                  let list = appModel.standardReaderLists.lists.first(where: { $0.uri == uri }) {
            Task { await appModel.standardReaderLists.select(list) }
        } else if let feed = slot.primaryFeed {
            activatePrimaryFeed(feed)
        }
    }

    private func rootSection(for slot: NewsTabSlot) -> NewsRootSection? {
        if slot.savedListSource != nil { return .readLater }
        if case .standardList = slot { return .lists }
        if case .topic = slot { return .feeds }
        guard slot.primaryFeed != nil else { return nil }
        return .feeds
    }

    private func viewerDidChange(_ oldValue: String?, _ viewerDID: String?) {
        appModel.pendingKeyboardSection = nil
        appModel.isGlobalPostComposerPresented = false
        isTabConfigurationLoaded = false
        sceneModel.updateContext(viewerDID: viewerDID, availableTabs: availableTabs)
        appModel.loadPrimaryTabPreferences()
        slotFeeds = appModel.primaryTabFeeds
        applyStartupDestination()
        reconcileRootSection()
        isTabConfigurationLoaded = true
        preparePodcastLibrary()
    }

    private func primaryTabFeedsChanged(
        _ oldValue: [NewsPrimaryFeed],
        _ feeds: [NewsPrimaryFeed]
    ) {
        slotFeeds = feeds
        guard selectedSection != .lists else { return }

        if let selectedFeed = selectedSlot.primaryFeed,
           !appModel.visiblePrimaryTabFeedChoices.contains(selectedFeed) {
            if let firstFeed = navigableFeeds.first {
                selectPrimaryFeed(firstFeed)
            } else {
                selectedSlot = .readLater
            }
        } else if let activePrimaryFeed {
            activatePrimaryFeed(activePrimaryFeed)
        }
    }

    private func availableTabsChanged(_ oldValue: [NewsTab], _ tabs: [NewsTab]) {
        sceneModel.updateContext(viewerDID: appModel.viewerDID, availableTabs: tabs)
    }

    private func sceneTabChanged(_ oldValue: NewsTab, _ tab: NewsTab) {
        guard isTabConfigurationLoaded, selectedSection != .lists else { return }
        switch tab {
        case .library:
            let preferred: NewsPrimaryFeed = appModel.readerListSource == .following ? .following : .subscribed
            let choices = appModel.visiblePrimaryTabFeedChoices
            if choices.contains(preferred) {
                selectPrimaryFeed(preferred)
            } else if let feed = choices.first(where: { $0 == .subscribed || $0 == .following }) {
                selectPrimaryFeed(feed)
            } else {
                selectedSlot = .readLater
            }
        case .saved:
            selectedSlot = appModel.readerListSource == .archive && showsArchiveTab
                ? .archive
                : .readLater
        case .search:
            break
        }
    }

    private func readerListSourceChanged(
        _ oldValue: ReaderListSource,
        _ source: ReaderListSource
    ) {
        guard isTabConfigurationLoaded,
              selectedSection != .lists,
              sceneModel.selectedTab == .library,
              let feed = primaryFeed(for: source)
        else { return }
        selectPrimaryFeed(feed)
    }

    private func sidebarSelectionChanged(_ oldValue: SidebarSelection?, _ selection: SidebarSelection?) {
        guard isTabConfigurationLoaded else { return }
        switch selection {
        case .publication:
            showSelectedLibraryScope()
        case .myPublications:
            selectPrimaryFeed(.subscribed)
            sceneModel.resetPath(for: .library)
        default:
            break
        }
    }

    private func showSelectedLibraryScope() {
        guard isTabConfigurationLoaded else { return }
        // Moving into Library must not invoke selectReaderListSource: that resets
        // the publication/folder which the sidebar or Profile just selected.
        let source: ReaderListSource = appModel.readerListSource == .following ? .following : .subscribed
        appModel.readerListSource = source
        appModel.publicationSidebarTab = source == .following ? .following : .subscribed
        ReaderListSourceStorage.save(source)
        selectPrimaryFeed(source == .following ? .following : .subscribed)
        sceneModel.resetPath(for: .library)
    }

    private func reconcileVisibleSelection() {
        guard isTabConfigurationLoaded else { return }
        if selectedSlot == .archive, !showsArchiveTab {
            selectedSlot = .readLater
        }
        primaryTabFeedsChanged(slotFeeds, appModel.primaryTabFeeds)
    }

    private func selectPrimaryFeed(_ feed: NewsPrimaryFeed) {
        selectedSlot = NewsTabSlot(feed)
        activatePrimaryFeed(feed)
    }

    private func activatePrimaryFeed(_ feed: NewsPrimaryFeed) {
        if let source = feed.readerListSource,
           appModel.readerListSource != source {
            sceneModel.prepareForReaderSourceChange(from: appModel.readerListSource, to: source)
            appModel.selectReaderListSource(source)
        }
        sceneModel.select(feed.newsTab, availableTabs: availableTabs)
        if let viewerDID = appModel.viewerDID {
            NewsPrimaryFeedStorage.saveLastFeed(feed, viewerDID: viewerDID)
        }
    }

    private func primaryFeed(for source: ReaderListSource) -> NewsPrimaryFeed? {
        switch source {
        case .subscribed:
            .subscribed
        case .following:
            .following
        case .readLater, .archive:
            nil
        }
    }

    private func bulkReadScope(for feed: NewsPrimaryFeed) -> ReaderMarkReadScope {
        switch feed {
        case .subscribed, .following:
            return ReaderMarkReadScope.selectedFeed(appModel.feedSelection)
        }
    }
}

private struct NewsFeedShellView: View {
    @Environment(SocialWireAppModel.self) private var appModel
    @Environment(\.openURL) private var openURL
    @State private var presentedSheet: NewsShellSheet?
    @State private var suppressesContentTaps = false
    @State private var tapGateReleaseTask: Task<Void, Never>?
    @GestureState private var horizontalDragOffset: CGFloat = 0
    @GestureState private var isSectionSwiping = false

    let title: String
    let tab: NewsTab
    let sceneModel: NewsSceneModel
    @Binding var isProfilePresented: Bool
    let navigationItems: [NewsNavigationItem]
    @Binding var selection: NewsTabSlot
    let supportsUnreadFilter: Bool
    let bulkReadScope: ReaderMarkReadScope
    let usesSidebarNavigation: Bool

    private enum NewsShellSheet: String, Identifiable {
        case addPublication
        case newFolder
        case importOPML

        var id: String { rawValue }
    }

    private var effectiveTitle: String {
        if tab == .library, let publication = appModel.selectedPublication {
            return publication.title
        }
        return title
    }

    var body: some View {
        NavigationStack(path: pathBinding) {
            ZStack {
                NewsContentColumn(selectedTab: tab, sceneModel: sceneModel)
                    .environment(
                        \.suppressesNewsContentActions,
                        isSectionSwiping || suppressesContentTaps
                    )
                    .environment(\.openURL, guardedOpenURLAction)
                    .allowsHitTesting(!isSectionSwiping && !suppressesContentTaps)
                    .offset(x: horizontalDragOffset)
            }
            .contentShape(Rectangle())
            .simultaneousGesture(usesSidebarNavigation ? nil : sectionSwipeGesture)
                .toolbar { toolbarContent }
                .navigationDestination(for: NewsRoute.self) { route in
                    NewsRouteDestination(route: route, tab: tab, sceneModel: sceneModel)

                }
        }
        .sheet(item: $presentedSheet) { sheet in
            switch sheet {
            case .addPublication:
                AddPublicationView()
            case .newFolder:
                NewFolderView()
            case .importOPML:
                OPMLImportView()
            }
        }
    }

    @ToolbarContentBuilder
    private var toolbarContent: some ToolbarContent {
        ToolbarItem(placement: .principal) {
            Text(effectiveTitle)
                .font(.headline)
        }
        if !usesSidebarNavigation {
            // A regular symbol-and-title item, so on iPhone Duo it joins the vertical side
            // toolbar with the other actions instead of staying in a horizontal bar.
            ToolbarItem(placement: trailingPlacement) {
                NewsFeedPicker(items: navigationItems, selection: $selection)
            }
            ToolbarItem(placement: leadingPlacement) {
                Button {
                    isProfilePresented = true
                } label: {
                    ViewerProfileAvatar(size: 30)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Profile")
            }
            if tab == .library && appModel.readerListSource == .subscribed {
                ToolbarItem(placement: trailingPlacement) {
                    Menu {
                        Button("Add Publication", systemImage: "plus.circle") {
                            presentedSheet = .addPublication
                        }
                        Button("New Folder", systemImage: "folder.badge.plus") {
                            presentedSheet = .newFolder
                        }
                        Button("Import OPML", systemImage: "square.and.arrow.down") {
                            presentedSheet = .importOPML
                        }
                    } label: {
                        Label("Add", systemImage: "plus")
                    }
                    .help("Add a publication, folder, or OPML subscription list")
                }
            }
        }
        if supportsUnreadFilter {
            ToolbarItem(placement: trailingPlacement) {
                Button("Filter Unread", systemImage: unreadFilterSystemImage) {
                    Task {
                        await appModel.applyReaderFilter(appModel.readerFilter == .unread ? .all : .unread)
                    }
                }
                .accessibilityValue(appModel.readerFilter == .unread ? "On" : "Off")
            }
        }
        if bulkReadScope != .unavailable {
            ToolbarItem(placement: trailingPlacement) {
                FeedMarkReadButton(
                    contextID: "\(appModel.viewerDID ?? ""):news:\(bulkReadScope)",
                    refreshRevision: appModel.readAgeRevision,
                    scopeTitle: bulkReadTitle,
                    loadOptions: { onOptions in
                        try await appModel.readAgeOptions(for: bulkReadScope, onOptions: onOptions)
                    },
                    markAllRead: { await appModel.markRead(for: bulkReadScope) },
                    markOlderRead: { try await appModel.markRead(for: bulkReadScope, before: $0.before) },
                    markAllUnread: { await appModel.markUnread(for: bulkReadScope) }
                )
            }
        }
    }

    /// The bar placements differ by platform; macOS has no top bar edges.
    private var leadingPlacement: ToolbarItemPlacement {
        #if os(macOS)
        .navigation
        #else
        .topBarLeading
        #endif
    }

    private var trailingPlacement: ToolbarItemPlacement {
        #if os(macOS)
        .primaryAction
        #else
        .topBarTrailing
        #endif
    }

    private var pathBinding: Binding<[NewsRoute]> {
        Binding(
            get: { sceneModel.path(for: tab) },
            set: { sceneModel.setPath($0, for: tab) }
        )
    }

    private var unreadFilterSystemImage: String {
        appModel.readerFilter == .unread
            ? "line.3.horizontal.decrease.circle.fill"
            : "line.3.horizontal.decrease.circle"
    }

    private var bulkReadTitle: String {
        switch bulkReadScope {
        case .publication(let id):
            appModel.publication(forId: id)?.title ?? "This Publication"
        case .folder(let key):
            appModel.folders.first { $0.uri.hasSuffix("/\(key)") }?.value.name ?? "This Folder"
        default:
            effectiveTitle
        }
    }

    private var sectionSwipeGesture: some Gesture {
        DragGesture(minimumDistance: 20)
            .onChanged { value in
                guard abs(value.translation.width) > abs(value.translation.height) else { return }
                tapGateReleaseTask?.cancel()
                suppressesContentTaps = true
            }
            .updating($horizontalDragOffset) { value, offset, _ in
                guard abs(value.translation.width) > abs(value.translation.height) else { return }
                offset = value.translation.width
            }
            .updating($isSectionSwiping) { value, isSwiping, _ in
                isSwiping = abs(value.translation.width) > abs(value.translation.height)
            }
            .onEnded { value in
                releaseTapGateAfterSwipe()
                guard abs(value.translation.width) > abs(value.translation.height) else { return }
                let projectedWidth = value.predictedEndTranslation.width
                let distance = abs(projectedWidth) > abs(value.translation.width)
                    ? projectedWidth
                    : value.translation.width
                guard abs(distance) >= 60,
                      let currentIndex = navigationItems.firstIndex(where: { $0.slot == selection })
                else { return }

                let destinationIndex = distance < 0 ? currentIndex + 1 : currentIndex - 1
                guard navigationItems.indices.contains(destinationIndex) else { return }
                withAnimation(.snappy) {
                    selection = navigationItems[destinationIndex].slot
                }
            }
    }

    private var guardedOpenURLAction: OpenURLAction {
        OpenURLAction { url in
            guard !isSectionSwiping, !suppressesContentTaps else { return .discarded }
            openURL(url)
            return .handled
        }
    }

    private func releaseTapGateAfterSwipe() {
        tapGateReleaseTask?.cancel()
        tapGateReleaseTask = Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(150))
            guard !Task.isCancelled else { return }
            suppressesContentTaps = false
        }
    }
}


private struct NewsSectionPager<Content: View, EmptyContent: View>: View {
    let items: [NewsNavigationItem]
    @Binding var selection: NewsTabSlot
    @ViewBuilder let content: (NewsTabSlot) -> Content
    @ViewBuilder let emptyContent: () -> EmptyContent
    var body: some View {
        if items.isEmpty {
            emptyContent()
        } else {
            content(selection)
        }
    }
}

private struct NewsNavigationItem: Identifiable, Hashable {
    let slot: NewsTabSlot
    let title: String
    let systemImage: String

    var id: NewsTabSlot { slot }

    init(slot: NewsTabSlot, title: String, systemImage: String) {
        self.slot = slot
        self.title = title
        self.systemImage = systemImage
    }

    init(feed: NewsPrimaryFeed) {
        slot = NewsTabSlot(feed)
        title = feed.title
        systemImage = feed.systemImage
    }
}

private struct NewsFeedPicker: View {
    let items: [NewsNavigationItem]
    @Binding var selection: NewsTabSlot

    var body: some View {
        Menu {
            ForEach(items) { item in
                Button {
                    selection = item.slot
                } label: {
                    Label(item.title, systemImage: selection == item.slot ? "checkmark" : item.systemImage)
                }
            }
        } label: {
            if let selected = items.first(where: { $0.slot == selection }) {
                Label(selected.title, systemImage: selected.systemImage)
            }
        }
        .accessibilityIdentifier("news-feed-picker")
        .accessibilityValue(items.first(where: { $0.slot == selection })?.title ?? "")
    }
}
