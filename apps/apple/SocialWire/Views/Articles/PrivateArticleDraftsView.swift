import SwiftUI

struct PrivateArticleDraftsView: View {
    @Environment(SocialWireAppModel.self) private var appModel
    @State private var drafts: [PrivateArticleDraft] = []
    @State private var preferredColumn = NavigationSplitViewColumn.sidebar
    @State private var successFeedback = 0
    @State private var selection: PrivateArticleDraft.ID?
    @State private var isLoading = false
    @State private var isCreating = false
    @State private var showsPublished = false
    @State private var editingDraft: PrivateArticleDraft?
    @State private var errorMessage: String?
    @State private var loadedViewer: String?
    @State private var deletingDraft: PrivateArticleDraft?
    @State private var isDeleting = false
    @State private var needsCleanup = false
    @State private var deletionError: String?
    @State private var publishDraft: PrivateArticleDraft?
    @State private var isPublishing = false
    @State private var scheduleDraft: PrivateArticleDraft?
    @State private var publishAt = SkejScheduleTime.nextSlot()
    @State private var previewCover: ArticleCover?
    @State private var publishError: String?

    var body: some View {
        NavigationSplitView(preferredCompactColumn: $preferredColumn) {
            List(drafts, selection: $selection) { draft in
                NavigationLink(value: draft.id) {
                    VStack(alignment: .leading) {
                        Text(draft.title.isEmpty ? "Untitled Article" : draft.title)
                        if let date = DateFormatters.date(from: draft.updatedAt) {
                            Text(date, format: .dateTime.year().month().day())
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
                .tag(draft.id)
            }
            .overlay {
                if isLoading {
                    ProgressView()
                } else if let errorMessage {
                    ContentUnavailableView {
                        Label("Articles Unavailable", systemImage: "exclamationmark.triangle")
                    } description: {
                        Text(errorMessage)
                    } actions: {
                        Button("Retry") { Task { await load() } }
                    }
                } else if drafts.isEmpty {
                    ContentUnavailableView("No Article Drafts", systemImage: "doc.text")
                }
            }
            .safeAreaInset(edge: .bottom) {
                if needsCleanup || isDeleting {
                    VStack(alignment: .leading, spacing: 6) {
                        if isDeleting {
                            ProgressView("Deleting Draft Files…")
                        } else {
                            Text("Draft deletion needs verification or file cleanup.")
                                .font(.caption)
                            Button("Retry Cleanup") { Task { await deleteOrRetry(nil) } }
                                .disabled(isPublishing || isLoading)
                        }
                    }
                    .padding()
                }
            }
            .navigationTitle("Articles")
            .toolbar {
                Button("Published Articles", systemImage: "doc.text.magnifyingglass") { showsPublished = true }
                    .disabled(appModel.viewerDID == nil)
                Button("New Article", systemImage: "plus") { isCreating = true }
                Button("Refresh", systemImage: "arrow.clockwise") { Task { await load() } }
                    .disabled(isLoading)
            }
        } detail: {
            if let draft = drafts.first(where: { $0.id == selection }) {
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        Text(draft.title.isEmpty ? "Untitled Article" : draft.title)
                            .font(.title)
                        VStack(alignment: .leading, spacing: 12) {
                            Button("Edit Article") { editingDraft = draft }
                                .disabled(draft.isLocked || isPublishing)
                            if draft.payload["publishedUri"] == nil && draft.payload["scheduleRecordKey"] == nil {
                                Button(draft.payload["publishingRecordKey"] == nil ? "Publish" : "Retry Publishing") {
                                    publishDraft = draft
                                }
                                .disabled(isPublishing || (draft.payload["coverAssetId"] != nil && previewCover == nil))
                                if SchedulingModel.isEnabled && ArticleScheduler.supports(draft) {
                                    Button("Schedule…") {
                                        publishAt = SkejScheduleTime.nextSlot()
                                        scheduleDraft = draft
                                    }
                                    .disabled(isPublishing)
                                }
                            } else if draft.payload["publishedUri"] != nil {
                                Label("Published", systemImage: "checkmark.circle")
                            } else {
                                Text(draft.payload["scheduleUri"] == nil ? "Check Scheduled Posts to verify scheduling." : "Scheduled")
                            }
                            if !draft.isLocked {
                                Button("Delete Draft", role: .destructive) { deletingDraft = draft }
                                    .disabled(isPublishing || isLoading)
                            }
                        }
                        if draft.payload["coverAssetId"] != nil {
                            if let previewCover {
                                Image(decorative: previewCover.preview, scale: 1).resizable().scaledToFit()
                            } else {
                                Text("Cover preview unavailable. Open Edit Article to review the cover.")
                            }
                        }
                        if let publishError { Text(publishError).foregroundStyle(.secondary) }
                        Text(draft.markdown)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .textSelection(.enabled)
                    }
                    .frame(maxWidth: 760, alignment: .leading)
                    .padding()
                }
            } else {
                ContentUnavailableView("Select an Article", systemImage: "doc.text")
            }
        }
        .sensoryFeedback(.success, trigger: successFeedback)
        .disabled(isDeleting)
        .confirmationDialog("Delete Draft?", isPresented: Binding(
            get: { deletingDraft != nil },
            set: { if !$0 { deletingDraft = nil } }
        ), titleVisibility: .visible, presenting: deletingDraft) { draft in
            Button("Delete Draft", role: .destructive) { Task { await deleteOrRetry(draft) } }
            Button("Cancel", role: .cancel) {}
        } message: { draft in
            Text("This permanently deletes “\(draft.title.isEmpty ? "Untitled Article" : draft.title)” and its private files from your Space on all devices.")
        }
        .alert("Draft Deletion Incomplete", isPresented: Binding(
            get: { deletionError != nil },
            set: { if !$0 { deletionError = nil } }
        )) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(deletionError ?? "")
        }
        .sheet(isPresented: $showsPublished) {
            if let viewer = appModel.viewerDID {
                PublishedArticlesView(viewer: viewer).id(viewer)
            }
        }
        .sheet(isPresented: $isCreating) {
            NavigationStack {
                NewPrivateArticleView { await load() }
            }
        }
        .sheet(item: $editingDraft) { draft in
            NavigationStack {
                NewPrivateArticleView(draft: draft) { await load() }
            }
        }
        .task(id: drafts.first(where: { $0.id == selection }).map { "\($0.id)-\($0.revision)" }) {
            previewCover = nil
            guard let draft = drafts.first(where: { $0.id == selection }), draft.payload["coverAssetId"] != nil,
                  let space = try? await appModel.xrpc.personalSpaceClient(), space.did == loadedViewer else { return }
            let cover = try? await ArticleCover.load(draft, reader: PrivateArticleDraftReader(client: space))
            guard !Task.isCancelled else { return }
            previewCover = cover
        }
        .sheet(item: $scheduleDraft) { draft in
            Form {
                Text(draft.title).font(.headline)
                ScheduleTimePicker(date: $publishAt)
                HStack {
                    Button("Cancel", role: .cancel) { scheduleDraft = nil }
                    Spacer()
                    Button("Schedule Article") {
                        scheduleDraft = nil
                        Task { await publish(draft, at: publishAt) }
                    }
                    .buttonStyle(.borderedProminent)
                }
            }
            .formStyle(.grouped)
#if os(macOS)
            .frame(width: 440, height: 310)
#endif
            .presentationDetents([.medium, .large])
        }
        .alert("Publish Article?", isPresented: Binding(
            get: { publishDraft != nil },
            set: { if !$0 { publishDraft = nil } }
        ), presenting: publishDraft) { draft in
            Button("Publish") { Task { await publish(draft) } }
            Button("Cancel", role: .cancel) { }
        } message: { _ in
            Text("This makes the article and any cover image public on your selected publication.")
        }
        .task(id: appModel.viewerDID) { await load() }
    }

    private func deleteOrRetry(_ draft: PrivateArticleDraft?) async {
        guard let viewer = loadedViewer, appModel.viewerDID == viewer, !isPublishing, !isDeleting else { return }
        isDeleting = true
        defer { isDeleting = false }
        do {
            let client = try await appModel.xrpc.personalSpaceClient()
            guard client.did == viewer, appModel.viewerDID == viewer else { return }
            let writer = PrivateArticleDraftWriter(client: client)
            if let draft {
                try await writer.delete(draft)
                successFeedback += 1
            } else {
                try await writer.retryCleanup()
            }
        } catch {
            guard appModel.viewerDID == viewer else { return }
            deletionError = error.localizedDescription
        }
        guard appModel.viewerDID == viewer else { return }
        await load()
    }

    private func publish(_ draft: PrivateArticleDraft, at date: Date? = nil) async {
        guard let viewer = appModel.viewerDID else { return }
        isPublishing = true
        publishError = nil
        defer { isPublishing = false }
        do {
            if let date {
                try await ArticleScheduler(xrpc: appModel.xrpc, gateway: appModel.gateway, viewer: viewer)
                    .schedule(draft, at: date)
            } else {
                try await ArticlePublisher(xrpc: appModel.xrpc).publish(draft, viewer: viewer)
            }
            guard appModel.viewerDID == viewer else { return }
            successFeedback += 1
            await load()
        } catch {
            guard appModel.viewerDID == viewer else { return }
            publishError = error.localizedDescription
            await load()
        }
    }

    private func load() async {
        let viewer = appModel.viewerDID
        if loadedViewer != viewer {
            drafts = []
            selection = nil
            publishError = nil
            deletingDraft = nil
            deletionError = nil
            needsCleanup = false
            loadedViewer = viewer
        }
        errorMessage = nil
        guard let viewer else { return }
        isLoading = true
        defer { isLoading = false }
        do {
            let client = try await appModel.xrpc.personalSpaceClient()
            guard client.did == viewer, appModel.viewerDID == viewer else { return }
            needsCleanup = PrivateArticleDraftWriter(client: client).hasPendingCleanup
            let result = try await PrivateArticleDraftReader(client: client).drafts()
            guard !Task.isCancelled, appModel.viewerDID == viewer else { return }
            drafts = result
            if let selection, !result.contains(where: { $0.id == selection }) {
                self.selection = nil
            }
        } catch {
            guard !Task.isCancelled, appModel.viewerDID == viewer else { return }
            errorMessage = error.localizedDescription
        }
    }
}
