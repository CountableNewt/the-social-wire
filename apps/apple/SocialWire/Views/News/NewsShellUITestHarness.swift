#if DEBUG
import Feeds
import SwiftUI

/// Deterministic shell used only by UI automation so navigation chrome can be tested without live OAuth.
struct NewsShellUITestHarness: View {
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @State private var fixtureModel = SocialWireAppModel(gatewayURLSession: NewsShellUITestTransport.session())
    @State private var isShellConfigured = false
    @State private var lastFeedAction = "Ready"
    @State private var readAgeRevision = 0
#if os(macOS)
    @State private var countsLoaded = false
#endif

    var body: some View {
        if ProcessInfo.processInfo.arguments.contains("--ui-testing-post-actions") {
            if isShellConfigured, let environment = fixtureModel.currentSocialEnvironment() {
                NavigationStack {
                    VStack(spacing: 24) {
                        Text("Post Action Fixture")
                        PostActionsView(post: TimelinePost(
                            uri: "at://did:plc:bbbbbbbbbbbbbbbbbbbbbbbb/app.bsky.feed.post/fixture",
                            cid: "fixture-cid",
                            author: TimelineAuthor(did: "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb", handle: "fixture.test"),
                            text: "A fixture post for inspecting account actions.", createdAt: .now
                        ))
                    }
                    .padding()
                }
                .environment(fixtureModel)
                .socialEnvironment(environment)
            } else {
                ProgressView().task {
                    fixtureModel.authService.configureNewsShellFixtureSession(
                        includePodcastPermissions: !ProcessInfo.processInfo.arguments.contains("--ui-testing-podcast-permissions")
                    )
                    isShellConfigured = true
                }
            }
        } else if ProcessInfo.processInfo.arguments.contains("--ui-testing-read-age") {
            readAgeFixture
        } else if ProcessInfo.processInfo.arguments.contains("--ui-testing-feed-position") {
            if isShellConfigured {
                EntryListView().environment(fixtureModel)
            } else {
                ProgressView().task {
                    fixtureModel.authService.configureNewsShellFixtureSession(
                        includePodcastPermissions: !ProcessInfo.processInfo.arguments.contains("--ui-testing-podcast-permissions")
                    )
                    fixtureModel.feedSelection = .topLevel(.subscribed)
                    fixtureModel.readerListSource = .subscribed
                    fixtureModel.readerFilter = .all
                    fixtureModel.entries = (1...40).map { index in
                        var entry = Self.entry(index: index)
                        entry.title = "Feed Position Story \(index)"
                        return entry
                    }
                    if ProcessInfo.processInfo.arguments.contains("--seed-feed-position"),
                       let scope = FeedPositionScope(viewer: fixtureModel.viewerDID, selection: .topLevel(.subscribed), filter: .all) {
                        let entry = fixtureModel.entries[22]
                        scope.store(FeedPosition(entryId: entry.entryId, publishedAt: entry.publishedAt, updatedAt: DateFormatters.string()))
                    }
                    isShellConfigured = true
                }
            }
        } else {
            shell
        }
    }

    private var readAgeFixture: some View {
        VStack(spacing: 24) {
            Text(lastFeedAction).accessibilityIdentifier("feed-action-result")
            FeedMarkReadButton(
                contextID: "read-age-fixture",
                refreshRevision: readAgeRevision,
                scopeTitle: "Test Feed",
                loadOptions: { onOptions in
                    let options = [
                        FeedReadAgeOption(days: 1, before: "2026-09-02T05:00:00Z", count: 6),
                        FeedReadAgeOption(days: 2, before: "2026-09-01T05:00:00Z", count: 4),
                        FeedReadAgeOption(days: 4, before: "2026-08-30T05:00:00Z", count: 1),
                        FeedReadAgeOption(days: 7, before: "2026-08-27T05:00:00Z", count: 1),
                        FeedReadAgeOption(days: 8, before: "2026-08-26T05:00:00Z", count: 1),
                    ].filter { readAgeRevision == 0 || $0.days != 2 }
                    if ProcessInfo.processInfo.arguments.contains("--ui-testing-read-age-stream") {
                        onOptions(Array(options.prefix(1)))
                        try await Task.sleep(for: .seconds(5))
                    }
                    onOptions(options)
#if os(macOS)
                    countsLoaded = true
#endif
                    return options
                },
                markAllRead: { lastFeedAction = "All Read" },
                markOlderRead: { lastFeedAction = "Read Before \($0.before)" },
                markAllUnread: { lastFeedAction = "All Unread" }
            )
#if os(macOS)
            if countsLoaded { Text("Counts Loaded") }
#endif
            Button("Read Yesterday's Stories") { readAgeRevision += 1 }
                .accessibilityIdentifier("fixture-read-stories")
        }
    }

    private var shell: some View {
        Group {
            if isShellConfigured {
                NewsShellView()
                    .environment(fixtureModel)
                    .environment(\.horizontalSizeClass,
                                 ProcessInfo.processInfo.arguments.contains("--ui-testing-compact-window")
                                    ? .compact : ProcessInfo.processInfo.arguments.contains("--ui-testing-regular-window")
                                        ? .regular : horizontalSizeClass)
                    .safeAreaInset(edge: .top) {
                        if ProcessInfo.processInfo.arguments.contains("--ui-testing-shell-routing") {
                            VStack {
                                HStack {
                                    Button("Hide Following") {
                                        fixtureModel.feedPreferences.visibleFeeds = [.readLater, .archive, .subscribed]
                                    }
                                    .accessibilityIdentifier("fixture-hide-following")
                                    Button("Select Publication") {
                                        // Same completed selection observed after Profile/sidebar selection;
                                        // no live OAuth, repository, or feed network dependency.
                                        let publication = Self.fixturePublication
                                        fixtureModel.selectedPublication = publication
                                        fixtureModel.feedSelection = .publication(publication.publicationId)
                                        fixtureModel.selectedSidebar = .publication(publication.publicationId)
                                        fixtureModel.entries = [Self.entry(index: 1)]
                                    }
                                    .accessibilityIdentifier("fixture-select-publication")
                                }
                                .buttonStyle(.bordered)
                                HStack {
                                    Button("Refresh Preferences") {
                                        fixtureModel.feedPreferences.feedsWithUnreadCounts = fixtureModel.feedPreferences.feedsWithUnreadCounts.isEmpty ? [.subscribed] : []
                                    }
                                    .accessibilityIdentifier("fixture-refresh-preferences")
                                    Text(fixtureScopeLabel)
                                        .accessibilityIdentifier("fixture-reader-scope")
                                }
                            }
                            .padding(.top, 50)
                        }
                    }
            } else {
                ProgressView()
                    .task {
                        if ProcessInfo.processInfo.arguments.contains("--ui-testing-reset-tabs") {
                            UserDefaults.standard.set(NewsStartupDestination.subscribed.rawValue,
                                                      forKey: NewsStartupDestination.key(viewerDID: "did:plc:fixture"))
                        }
                        fixtureModel.authService.configureNewsShellFixtureSession(
                            includePodcastPermissions: !ProcessInfo.processInfo.arguments.contains("--ui-testing-podcast-permissions")
                        )
                        fixtureModel.feedPreferences = ReaderFeedPreferences(
                            visibleFeeds: [.readLater, .archive, .subscribed, .following],
                            feedsWithUnreadCounts: [])

                        if ProcessInfo.processInfo.arguments.contains("--ui-testing-sidebar-publications") || ProcessInfo.processInfo.arguments.contains("--ui-testing-skyreader-lists") {
                            configureSidebarPublications()
                        }
                        if ProcessInfo.processInfo.arguments.contains("--ui-testing-topics-lists") {
                            fixtureModel.standardReaderLists.configureFixture(
                                lists: [StandardReaderList(
                                    uri: "at://did:plc:fixture/app.standard-reader.list/main",
                                    name: "Fixture List", description: "Stories From Fixture Publications",
                                    creatorDid: "did:plc:fixture", publications: [Self.fixturePublication.publicationId],
                                    publicationDetails: nil, users: [], owned: true, saved: true)] +
                                    (ProcessInfo.processInfo.arguments.contains("--ui-testing-list-swipes") ? [
                                        StandardReaderList(uri: "at://did:plc:fixture/app.standard-reader.list/second",
                                            name: "Second List", description: nil, creatorDid: "did:plc:fixture",
                                            publications: [], publicationDetails: nil, users: [], owned: true, saved: true)
                                    ] : []),
                                entries: [Self.entry(index: 1)],
                                skyreader: ProcessInfo.processInfo.arguments.contains("--ui-testing-skyreader-lists")
                                    ? SkyreaderListProjection(id: "skyreader:did:plc:fixture", title: "Skyreader",
                                        publicationIds: [Self.skyreaderFeedID],
                                        categories: [.init(id: "skyreader:did:plc:fixture/category/RXZlbnRz", title: "Events",
                                                           publicationIds: [Self.skyreaderFeedID])]) : nil)
                            if ProcessInfo.processInfo.arguments.contains("--ui-testing-empty-lists") {
                                fixtureModel.standardReaderLists.configureFixture(lists: [], entries: [])
                            }
                        }
                        // Start from the default Subscribed selection; avoid live fetch work.
                        fixtureModel.readerListSource = .subscribed
                        fixtureModel.feedSelection = .topLevel(.subscribed)
                        isShellConfigured = true
                    }
            }
        }
    }

    private var fixtureScopeLabel: String {
        switch fixtureModel.feedSelection {
        case .topLevel(let source): "All \(source.rawValue)"
        case .publication: "One Publication"
        case .folder: "One Folder"
        case .standardList: "One List"
        case .savedSource: "One Saved Source"
        }
    }

    private static let skyreaderFeedID = "rss:https://fixture.example/feed.xml"

    private func configureSidebarPublications() {
        let rows = ["Subscribed Publication", "Following Publication"].enumerated().map { index, title in
            let skyreader = index == 0 && ProcessInfo.processInfo.arguments.contains("--ui-testing-skyreader-lists")
            return SidebarPublicationRowDTO(
                publicationId: skyreader ? Self.skyreaderFeedID : "at://did:plc:fixture/site.standard.publication/\(index)",
                subscriptionPublicationId: nil, authorDid: "did:plc:fixture", authorHandle: "fixture.example",
                title: skyreader ? "Skyreader Fixture Feed" : title, iconUrl: nil, avatarUrl: nil, discoveredAt: "2026-10-26T00:00:00Z",
                appViewScope: PublicationAppViewScopeDTO(
                    authorDid: "did:plc:fixture", publicationAtUri: nil,
                    publicationScopeAtUris: [], publicationSiteUrls: []), unreadCount: 0)
        }
        let projection = PublicationSidebarResponseDTO(
            viewerDid: "did:plc:fixture", folders: nil, publicationPrefs: nil, folderSections: nil,
            allPublicationRows: rows, myPublications: [], subscribedUnfoldered: [rows[0]],
            followingTabPublications: [rows[1]], enrollAuthorDids: [],
            refreshedAt: "2026-10-26T00:00:00Z", unreadCountsByPublicationId: nil)
        fixtureModel.applyBootstrapStreamEvent(BootstrapStreamEventDTO(
            kind: .sidebarPriority, sidebarPriority: projection, sidebarSection: nil, unreadCounts: nil,
            selectedPublication: nil, entriesPage: nil, sidebarFolders: nil, lists: nil,
            warning: nil, error: nil, done: nil))
        fixtureModel.sidebarSubscribedPublicationsSectionExpanded = true
        fixtureModel.sidebarFollowingPublicationsSectionExpanded = true
    }

    private static let fixturePublication = DiscoveredPublication(
        publicationId: "at://did:plc:fixture/site.standard.publication/main",
        authorDid: "did:plc:fixture", authorHandle: "fixture.example",
        title: "Fixture Publication", discoveredAt: "2026-09-01T00:00:00Z")

    private static let fixtureTitle = "A Long Headline About Communities Building a More Open and Connected Social Web"

    private static func entry(index: Int) -> EntryListItem {
        EntryListItem(
            entryId: "ui-story-\(index)",
            title: index == 1 ? "A Short Headline" : fixtureTitle,
            summary: "People are sharing thoughtful stories and practical ideas across their communities every day.",
            publishedAt: "2026-09-02T12:00:00Z",
            formattedPublishedAt: "Today",
            thumbnailUrl: nil,
            thumbnailFallbackUrl: nil,
            originalUrl: "https://community-publications.example/story-\(index)"
        )
    }
}
#endif
