import SwiftUI

struct StandardReaderListsWorkspace: View {
    @Environment(SocialWireAppModel.self) private var appModel
    @Environment(\.openURL) private var openURL
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Binding var isProfilePresented: Bool
    @State private var listPage = ""
    @State private var showingReader = false
    @State private var compactColumn = NavigationSplitViewColumn.sidebar
    @State private var columnVisibility = NavigationSplitViewVisibility.all
    @State private var showingManagement = false
    @State private var pendingRemoval: StandardReaderList?
    @State private var feedback = 0
    @State private var openedEntryID: String?
    @State private var deferredReadEntryID: String?
    @State private var deferredReadViewerDID: String?
    @State private var entryOpenRevision = 0
    @State private var entryPendingTaggedSave: EntryListItem?
    @State private var refreshFeedback = 0

    private var model: StandardReaderListsModel { appModel.standardReaderLists }

    var body: some View {
        workspaceColumns
        .task(id: appModel.viewerDID) {
            await model.load()
            await selectInitialListIfNeeded()
        }
        .onChange(of: model.lists.map(\.uri)) { _, _ in
            Task { await selectInitialListIfNeeded() }
        }
        .onChange(of: model.skyreaderList?.id) { _, _ in
            Task { await selectInitialListIfNeeded() }
        }
        .onChange(of: showingReader) { _, showing in
            if !showing {
                entryOpenRevision += 1
                settleDeferredRead()
            }
        }
        .sheet(isPresented: $showingManagement) {
            StandardReaderListsManagementView(model: model, publications: availablePublications)
        }
        .confirmationDialog("Remove List?", isPresented: Binding(
            get: { pendingRemoval != nil },
            set: { if !$0 { pendingRemoval = nil } }
        ), titleVisibility: .visible, presenting: pendingRemoval) { list in
            Button(list.owned ? "Delete List" : "Remove List", role: .destructive) {
                Task {
                    do {
                        if list.owned { try await model.delete(list) }
                        else { try await model.save(list, remove: true) }
                        feedback += 1
                    } catch { appModel.errorMessage = error.localizedDescription }
                }
                pendingRemoval = nil
            }
            Button("Cancel", role: .cancel) { pendingRemoval = nil }
        } message: { list in
            Text(list.owned ? "Delete \(list.name) from your PDS?" : "Remove \(list.name) from your saved lists?")
        }
        .sensoryFeedback(.success, trigger: feedback)
        .sensoryFeedback(.impact(flexibility: .soft), trigger: refreshFeedback)
        .sheet(item: $entryPendingTaggedSave) { entry in taggedSaveSheet(entry) }
        .onChange(of: model.filter) { _, _ in
            entryOpenRevision += 1
            settleDeferredRead()
            openedEntryID = nil
            Task { await model.loadFeed() }
        }
        .onChange(of: model.activeID) { _, uri in
            listPage = model.skyreaderSelection == nil ? (uri ?? "") : (model.skyreaderList?.id ?? "")
            settleDeferredRead()
            entryOpenRevision += 1
        }
        .onChange(of: compactColumn) { previous, current in
            if previous == .detail, current != .detail {
                entryOpenRevision += 1
                settleDeferredRead()
            }
        }
        .onDisappear {
            entryOpenRevision += 1
            settleDeferredRead()
        }
        .onChange(of: appModel.viewerDID) { _, _ in
            deferredReadEntryID = nil
            deferredReadViewerDID = nil
            entryOpenRevision += 1
            openedEntryID = nil
            showingManagement = false
            pendingRemoval = nil
            compactColumn = .sidebar
            showingReader = false
        }
    }

    @ViewBuilder
    private var workspaceColumns: some View {
        #if os(iOS)
        if horizontalSizeClass == .regular {
            NavigationStack {
                pagedArticles
                    .navigationTitle(model.activeTitle ?? "Lists")
                    .toolbar { regularWidthToolbar }
                    .navigationDestination(isPresented: $showingReader) { readerColumn }
            }
        } else {
            splitWorkspace
        }
        #else
        splitWorkspace
        #endif
    }

    private var splitWorkspace: some View {
        NavigationSplitView(preferredCompactColumn: $compactColumn) {
            listsColumn
                .navigationTitle("Lists")
                .navigationSplitViewColumnWidth(min: 200, ideal: 250, max: 340)
                .toolbar { managementButton }
        } content: {
            pagedArticles
            .navigationTitle(model.activeTitle ?? "Articles")
            .navigationSplitViewColumnWidth(min: 260, ideal: 380, max: 520)
        } detail: {
            readerColumn
        }
    }

    #if os(iOS)
    @ToolbarContentBuilder
    private var regularWidthToolbar: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            Menu {
                if let list = model.skyreaderList {
                    Button(list.title) { Task { await model.selectSkyreader(list.id) } }
                }
                ForEach(model.lists) { list in
                    Button(list.name) { Task { await model.select(list) } }
                }
                Button("Manage Lists", systemImage: "plus") { showingManagement = true }
                    .disabled(!model.signedIn)
            } label: {
                Label("Lists", systemImage: "list.bullet")
            }
            .accessibilityIdentifier("lists.navigation")
        }
        ToolbarItem(placement: .primaryAction) {
            Button { isProfilePresented = true } label: { ViewerProfileAvatar(size: 30) }
                .accessibilityLabel("Profile")
        }
    }
    #endif

    private func selectInitialListIfNeeded() async {
        #if os(iOS)
        guard horizontalSizeClass == .regular, model.activeID == nil else { return }
        if let list = model.lists.first {
            await model.select(list)
        } else if let list = model.skyreaderList {
            await model.selectSkyreader(list.id)
        }
        #endif
    }

    @ViewBuilder
    private var pagedArticles: some View {
        #if os(iOS)
        if model.activeID != nil {
            TabView(selection: $listPage) {
                if let list = model.skyreaderList {
                    Group {
                        if listPage == list.id, model.skyreaderSelection != nil {
                            articlesColumn
                        } else {
                            ProgressView("Loading Articles")
                        }
                    }
                    .tag(list.id)
                }
                ForEach(model.lists) { list in
                    Group {
                        if list.uri == listPage, list.uri == model.selectedList?.uri {
                            articlesColumn
                        } else {
                            ProgressView("Loading Articles")
                        }
                    }
                    .tag(list.uri)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            .onAppear { listPage = model.selectedList?.uri ?? model.skyreaderList?.id ?? "" }
            .task(id: listPage) {
                if let skyreader = model.skyreaderList, listPage == skyreader.id {
                    guard model.skyreaderSelection == nil else { return }
                    openedEntryID = nil
                    await model.selectSkyreader(skyreader.id)
                } else if let list = model.lists.first(where: { $0.uri == listPage }),
                          list.uri != model.selectedList?.uri {
                    openedEntryID = nil
                    await model.select(list)
                }
            }
        } else {
            articlesColumn
        }
        #else
        articlesColumn
        #endif
    }

    private var sidebarLeadingPlacement: ToolbarItemPlacement {
        #if os(iOS)
        .topBarLeading
        #else
        .navigation
        #endif
    }

    @ToolbarContentBuilder
    private var managementButton: some ToolbarContent {
        ToolbarItem(placement: sidebarLeadingPlacement) {
            Button { isProfilePresented = true } label: { ViewerProfileAvatar(size: 30) }
                .accessibilityLabel("Profile")
        }
        ToolbarItem(placement: .primaryAction) {
            Button("Manage Lists", systemImage: "plus") { showingManagement = true }
                .disabled(!model.signedIn)
                .accessibilityIdentifier("lists.manage")
        }
    }

    @ViewBuilder
    private var readerColumn: some View {
        if let entry = model.selectedEntry {
            EntryDetailView(entry: entry)
        } else if model.isLoadingEntry {
            ProgressView("Loading Article")
        } else if let error = model.entryError {
            ContentUnavailableView {
                Label("Article Could Not Load", systemImage: "exclamationmark.triangle")
            } description: { Text(error) } actions: {
                if let id = openedEntryID, let item = model.entries.first(where: { $0.entryId == id }) {
                    Button("Retry") { open(item) }
                }
            }
        } else {
            ContentUnavailableView("Select an Article", systemImage: "doc.text")
        }
    }

    private var listsColumn: some View {
        List {
            if !model.signedIn {
                ContentUnavailableView("Sign In to Use Lists", systemImage: "person.crop.circle")
            } else {
                if model.isLoading { ProgressView("Loading Lists") }
                if let error = model.error {
                    Text(error).font(.callout).foregroundStyle(.secondary)
                    Button("Retry") { Task { await model.load(refresh: true) } }
                }
                if let list = model.skyreaderList {
                    Button {
                        openedEntryID = nil
                        compactColumn = .content
                        Task { await model.selectSkyreader(list.id) }
                    } label: {
                        Label(list.title, systemImage: "dot.radiowaves.left.and.right").readerFullWidthTapLabel()
                    }
                    .accessibilityIdentifier("lists.row.skyreader")
                    .accessibilityAddTraits(model.skyreaderSelection != nil ? .isSelected : [])
                }
                listSection("Your Lists", lists: model.lists.filter(\.owned))
                listSection("Saved Lists", lists: model.lists.filter { $0.saved && !$0.owned })
                if !model.isLoading, model.lists.isEmpty, model.skyreaderList == nil, model.error == nil {
                    ContentUnavailableView {
                        Label("No Lists Yet", systemImage: "list.bullet.rectangle")
                    } description: {
                        Text("Find a public list or create one with publications and creator accounts.")
                    } actions: {
                        Button("Add List") { showingManagement = true }
                    }
                }
            }
        }
        .listStyle(.sidebar)
        .refreshable { await model.load(refresh: true) }
        .accessibilityIdentifier("lists.navigation")
    }

    private func listSection(_ title: String, lists: [StandardReaderList]) -> some View {
        Section(title) {
            ForEach(lists) { list in
                Button {
                    openedEntryID = nil
                    compactColumn = .content
                    Task { await model.select(list) }
                } label: {
                    Label(list.name, systemImage: "list.bullet.rectangle")
                        .readerFullWidthTapLabel()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("lists.row.\(list.uri)")
                .accessibilityAddTraits(model.selectedList?.uri == list.uri ? .isSelected : [])
                .contextMenu {
                    if let url = StandardReaderListContract.shareURL(list.uri) {
                        ShareLink(item: url) { Label("Copy or Share Link", systemImage: "square.and.arrow.up") }
                    }
                    Button(list.owned ? "Delete List" : "Remove List", role: .destructive) {
                        pendingRemoval = list
                    }
                }
            }
        }
    }

    @ViewBuilder
    private var articlesColumn: some View {
        if model.activeID != nil {
            @Bindable var listModel = model
            VStack(spacing: 0) {
                List {
                    if let list = model.skyreaderList, let selection = model.skyreaderSelection {
                        if !list.categories.isEmpty {
                            Picker("Category", selection: Binding(get: { selection }, set: { id in Task { await model.selectSkyreader(id) } })) {
                                Text("All Feeds").tag(list.id)
                                ForEach(list.categories) { Text($0.title).tag($0.id) }
                            }
                            .pickerStyle(.menu)
                            .accessibilityIdentifier("lists.skyreader.category")
                        }
                        if !model.skyreaderPublicationIDs.isEmpty {
                            Picker("Publication", selection: Binding(get: { model.skyreaderPublicationID }, set: { id in
                                Task { await model.selectSkyreaderPublication(id) }
                            })) {
                                Text("All Publications").tag(Optional<String>.none)
                                ForEach(model.skyreaderPublicationIDs, id: \.self) { id in
                                    Text(appModel.publication(forId: id)?.title ?? id).tag(Optional(id))
                                }
                            }
                            .pickerStyle(.menu)
                            .accessibilityIdentifier("lists.skyreader.publication")
                        }
                    }
                    if let description = model.selectedList?.description, !description.isEmpty {
                        Text(description).font(.callout).foregroundStyle(.secondary)
                    }
                    if let selected = model.selectedList, !(selected.publicationDetails ?? []).isEmpty || !selected.users.isEmpty {
                        DisclosureGroup("Sources") {
                            ForEach(selected.publicationDetails ?? [], id: \.publicationId) { source in
                                Text(source.title)
                            }
                            ForEach(selected.users, id: \.self) { user in Text(user).font(.caption) }
                        }
                    }
                    if let error = model.feedError {
                        Text(error).foregroundStyle(.secondary)
                        Button("Retry") { Task { await model.loadFeed() } }
                    }
                    ForEach(model.entries) { item in
                        Button {
                            open(item)
                        } label: {
                            ArticleListRow(model: rowModel(item))
                                .readerFullWidthTapLabel()
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("lists.entry.\(item.entryId)")
                        .contextMenu {
                            if item.originalWebsiteURL != nil {
                                Button("Open on Website", systemImage: "safari") { openWebsite(item) }
                            }
                            Button("Open in Native Reader", systemImage: "doc.richtext") { open(item) }
                            Button("Save", systemImage: "bookmark") { Task { await save(item) } }
                            Button(appModel.isSembleReadLaterEnabled ? "Save With Note" : "Save With Tags",
                                   systemImage: appModel.isSembleReadLaterEnabled ? "note.text.badge.plus" : "tag") {
                                entryPendingTaggedSave = item
                            }
                            Button(rowModel(item).isRead ? "Mark As Unread" : "Mark As Read",
                                   systemImage: rowModel(item).isRead ? "book.closed" : "book") {
                                Task { await appModel.toggleRead(item) }
                            }
                        }
                        .task {
                            if item.entryId == model.entries.last?.entryId { await model.loadFeed(nextPage: true) }
                        }
                    }
                    if model.isLoadingFeed { ProgressView("Loading Articles") }
                    if model.cursor != nil && !model.isLoadingFeed {
                        Button("Load More") { Task { await model.loadFeed(nextPage: true) } }
                    }
                    if model.entries.isEmpty && !model.isLoadingFeed && model.feedError == nil {
                        ContentUnavailableView("No Articles", systemImage: "doc.text", description: Text("This list has no \(model.filter == .unread ? "unread " : "")articles yet."))
                    }
                }
                .refreshable {
                    entryOpenRevision += 1
                    settleDeferredRead()
                    await model.loadFeed()
                    refreshFeedback += 1
                }
                Picker("Articles", selection: $listModel.filter) {
                    Text("All").tag(ReaderFilter.all)
                    Text("Unread").tag(ReaderFilter.unread)
                }
                .pickerStyle(.segmented)
                .padding()
            }
            .accessibilityIdentifier("lists.articles")
        } else {
            ContentUnavailableView("Select a List", systemImage: "list.bullet.rectangle")
        }
    }

    private func openWebsite(_ entry: EntryListItem) {
        guard let url = entry.originalWebsiteURL else { return }
        Task {
            await appModel.recordExternalEntryOpen(entry)
            openURL(url)
        }
    }

    private func save(_ entry: EntryListItem, tags: [String] = [], note: String? = nil) async {
        await appModel.saveEntry(
            entryId: entry.entryId,
            url: entry.originalUrl.flatMap(URL.init(string:)),
            title: entry.title,
            excerpt: entry.summary,
            tags: tags,
            note: note
        )
        feedback += 1
    }

    @ViewBuilder
    private func taggedSaveSheet(_ entry: EntryListItem) -> some View {
        if appModel.isSembleReadLaterEnabled {
            SembleNoteEditorSheet { note in await save(entry, note: note) }
        } else {
            SavedTagEditorSheet(
                title: "Save With Tags",
                initialTags: [],
                suggestions: appModel.currentSavedTagCounts.map(\.tag)
            ) { tags in await save(entry, tags: tags) }
        }
    }

    private func open(_ item: EntryListItem) {
        let viewer = appModel.viewerDID
        let listURI = model.activeID
        entryOpenRevision += 1
        let revision = entryOpenRevision
        let previous = deferredReadViewerDID == viewer ? deferredReadEntryID : nil
        deferredReadEntryID = nil
        deferredReadViewerDID = nil
        openedEntryID = item.entryId
        compactColumn = .detail
        #if os(iOS)
        if horizontalSizeClass == .regular { showingReader = true }
        #endif
        Task {
            guard appModel.viewerDID == viewer else { return }
            if let previous, previous != item.entryId {
                await appModel.markRead(for: .entry(entryId: previous))
            }
            guard appModel.viewerDID == viewer, model.activeID == listURI,
                  entryOpenRevision == revision else { return }
            await model.openEntry(item)
            guard appModel.viewerDID == viewer, model.selectedEntry?.entryId == item.entryId,
                  entryOpenRevision == revision else { return }
            if model.filter == .unread {
                deferredReadEntryID = item.entryId
                deferredReadViewerDID = viewer
            } else {
                await appModel.markRead(for: .entry(entryId: item.entryId))
            }
        }
    }

    private func settleDeferredRead() {
        guard let entryID = deferredReadEntryID else { return }
        let viewer = deferredReadViewerDID
        deferredReadEntryID = nil
        deferredReadViewerDID = nil
        Task {
            guard viewer != nil, appModel.viewerDID == viewer else { return }
            await appModel.markRead(for: .entry(entryId: entryID))
        }
    }

    private func rowModel(_ item: EntryListItem) -> ArticleListRowModel {
        ArticleListRowModel(title: item.title, summary: item.summary, subtitle: item.displayPublishedAt,
            thumbnailURLs: [item.thumbnailUrl, item.thumbnailFallbackUrl].compactMap { $0.flatMap(URL.init(string:)) },
            publication: nil, reason: nil, reasonAccessibilityLabel: nil, tags: [],
            isRead: appModel.readAtByEntryId[item.entryId] != nil || item.isRead, showsReadState: true)
    }

    private var availablePublications: [StandardReaderListPublication] {
        var seen = Set<String>()
        return appModel.allPublicationRows.compactMap { publication in
            guard StandardReaderListContract.recordURI(publication.publicationId, collection: "site.standard.publication") != nil,
                  seen.insert(publication.publicationId).inserted else { return nil }
            return StandardReaderListPublication(publicationId: publication.publicationId, title: publication.title,
                authorDid: publication.authorDid, authorHandle: nil, iconUrl: nil, avatarUrl: nil)
        }
    }
}
