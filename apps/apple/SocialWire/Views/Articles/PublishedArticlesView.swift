import SwiftUI

struct PublishedArticlesView: View {
    let viewer: String
    @Environment(SocialWireAppModel.self) private var appModel
    @Environment(\.dismiss) private var dismiss
    @State private var preferredColumn = NavigationSplitViewColumn.sidebar
    @State private var deleteFeedback = 0
    @State private var articles: [PublishedArticle] = []
    @State private var selection: PublishedArticle.ID?
    @State private var editing: PublishedArticle?
    @State private var deleting: PublishedArticle?
    @State private var search = ""
    @State private var isBusy = false
    @State private var failure: String?

    private var store: PublishedArticleStore { PublishedArticleStore(xrpc: appModel.xrpc, viewer: viewer) }
    private var filtered: [PublishedArticle] {
        articles.filter {
            search.isEmpty || $0.title.localizedCaseInsensitiveContains(search)
                || $0.publicationName.localizedCaseInsensitiveContains(search)
        }
    }

    var body: some View {
        NavigationSplitView(preferredCompactColumn: $preferredColumn) {
            List(filtered, selection: $selection) { article in
                NavigationLink(value: article.id) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(article.title).font(.headline).lineLimit(2)
                        Text(article.publicationName).font(.caption).foregroundStyle(.secondary)
                        if let date = DateFormatters.date(from: article.publishedAt) {
                            Text(date, style: .date).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    .padding(.vertical, 4)
                }
            }
            .navigationTitle("Published Articles")
            .searchable(text: $search, prompt: "Title or Publication")
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button("Refresh", systemImage: "arrow.clockwise") { Task { await reload() } }
                        .disabled(isBusy)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }.disabled(isBusy)
                }
            }
            .navigationSplitViewColumnWidth(min: 210, ideal: 270, max: 360)
            .overlay {
                if isBusy {
                    ProgressView()
                } else if failure == nil && filtered.isEmpty {
                    if search.isEmpty {
                        ContentUnavailableView("No Published Articles", systemImage: "doc.text")
                    } else {
                        ContentUnavailableView.search(text: search)
                    }
                }
            }
        } detail: {
            if let article = filtered.first(where: { $0.id == selection }) {
                detail(article).id(article.id)
            } else {
                ContentUnavailableView("Select an Article", systemImage: "doc.text")
            }
        }
        .disabled(isBusy)
        .safeAreaInset(edge: .bottom) {
            if let failure {
                VStack(alignment: .leading, spacing: 8) {
                    Text(failure).foregroundStyle(.red)
                    Button("Refresh") { Task { await reload() } }.disabled(isBusy)
                }
                .padding()
            }
        }

#if os(macOS)
        .frame(minWidth: 740, idealWidth: 920, minHeight: 480, idealHeight: 640)
#endif
        .sensoryFeedback(.success, trigger: deleteFeedback)
        .interactiveDismissDisabled(isBusy)
        .task { await reload() }
        .onChange(of: appModel.viewerDID) { _, did in
            if did != viewer { dismiss() }
        }
        .sheet(item: $editing) { article in
            PublishedArticleEditor(article: article) { edit in
                try await store.update(article, edit: edit)
                editing = nil
                await reload()
            }
        }
        .confirmationDialog("Delete Published Article?", isPresented: Binding(
            get: { deleting != nil }, set: { if !$0 { deleting = nil } }
        ), titleVisibility: .visible, presenting: deleting) { article in
            Button("Delete Article", role: .destructive) { Task { await reload(deleting: article) } }
            Button("Cancel", role: .cancel) {}
        } message: { article in
            Text("This permanently deletes “\(article.title)” from your PDS. This can’t be undone.")
        }
    }

    private func detail(_ article: PublishedArticle) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text(article.title).font(.title.bold())
                Text(article.publicationName).foregroundStyle(.secondary)
                VStack(alignment: .leading, spacing: 12) {
                    Button("Edit Article", systemImage: "pencil") { editing = article }
                        .disabled(!article.canEdit)
                    Button("Delete Article", systemImage: "trash", role: .destructive) { deleting = article }
                        .disabled(!article.canDelete)
                }
                if !article.canDelete {
                    Text("Pckt does not support external editors.").foregroundStyle(.secondary)
                } else if !article.canEdit {
                    Text("A verified publication is required to edit this article.").foregroundStyle(.secondary)
                }
                if let path = article.fields["path"]?.string { Text(path).font(.caption.monospaced()) }
                if let description = article.fields["description"]?.string { Text(description).font(.headline) }
                if let tags = article.fields["tags"]?.array {
                    Text(tags.compactMap(\.string).joined(separator: ", ")).foregroundStyle(.secondary)
                }
                Divider()
                Text(article.fields["textContent"]?.string ?? article.editableMarkdown ?? "No text preview available.")
            }
            .textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(20)
        }
    }

    private func reload(deleting article: PublishedArticle? = nil) async {
        guard !isBusy, viewer == appModel.viewerDID else { return }
        isBusy = true
        failure = nil
        defer { isBusy = false }
        do {
            if let article {
                try await store.delete(article)
                deleteFeedback += 1
                articles.removeAll { $0.id == article.id }
                selection = nil
            }
            let result = try await store.list()
            guard viewer == appModel.viewerDID, !Task.isCancelled else { return }
            articles = result
        } catch {
            if viewer == appModel.viewerDID, !Task.isCancelled { failure = error.localizedDescription }
        }
    }
}
