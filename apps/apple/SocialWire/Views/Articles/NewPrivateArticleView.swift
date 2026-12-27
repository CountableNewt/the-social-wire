import SwiftUI

struct NewPrivateArticleView: View {
    @Environment(SocialWireAppModel.self) private var appModel
    @Environment(\.dismiss) private var dismiss

    var draft: PrivateArticleDraft? = nil
    var sourceURL: URL? = nil
    let onSaved: () async -> Void
    @State private var draftID = UUID().uuidString.lowercased()
    @State private var mutationID = UUID().uuidString.lowercased()
    @State private var createdAt = ISO8601DateFormatter().string(from: Date())
    @State private var publications: [ArticlePublication] = []
    @State private var publicationURI = ""
    @State private var publicationError: String?
    @State private var title = ""
    @State private var markdown = ""
    @State private var excerpt = ""
    @State private var path = ""
    @State private var tags: [String] = []
    @State private var pendingTag = ""
    @State private var previewing = false
    @State private var cover: ArticleCover.Change = .keep
    @State private var isSaving = false
    @State private var errorMessage: String?

    var body: some View {
        Form {
            Picker("Publication", selection: $publicationURI) {
                Text("Select a Publication").tag("")
                if !publicationURI.isEmpty && !publications.contains(where: { $0.id == publicationURI }) {
                    Text("Current Publication Unavailable").tag(publicationURI)
                }
                ForEach(publications) { publication in
                    Text(publication.name).tag(publication.id)
                        .disabled(!publication.isExternalEditingSupported)
                }
            }
            if let publicationError {
                Text(publicationError).font(.caption).foregroundStyle(.secondary)
            }
            TextField("Title", text: $title)
                .font(.title2)
            TextField("Excerpt", text: $excerpt, axis: .vertical)
                .lineLimit(2...4)
            TextField("Path", text: $path)
            ArticleTagsField(tags: $tags, pending: $pendingTag)
            ArticleCoverPicker(draft: draft, change: $cover)
            Picker("Body", selection: $previewing) {
                Text("Markdown").tag(false)
                Text("Preview").tag(true)
            }
            .pickerStyle(.segmented)
            .frame(maxWidth: 300)
            Group {
                if previewing {
                    ScrollView {
                        Text((try? AttributedString(markdown: markdown, options: .init(
                            interpretedSyntax: .inlineOnlyPreservingWhitespace
                        ))) ?? AttributedString(markdown))
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                } else {
                    TextEditor(text: $markdown)
                        .accessibilityLabel("Article Markdown")
                }
            }
            .font(.body)
            .frame(minHeight: 180)
            if let errorMessage {
                Text(errorMessage).foregroundStyle(.red)
            }
        }
        .disabled(isSaving)
        .onChange(of: appModel.viewerDID) { dismiss() }
        .formStyle(.grouped)
#if os(macOS)
        .frame(minWidth: 580, minHeight: 460)
#endif
        .navigationTitle(sourceURL != nil ? "Send to Draft" : draft == nil ? "New Article" : "Edit Article")
        .onAppear {
            if let draft {
                tags = draft.payload["tags"]?.array?.compactMap(\.string) ?? []
                title = draft.title
                markdown = draft.markdown
                publicationURI = draft.payload["publicationUri"]?.string ?? ""
                excerpt = draft.payload["excerpt"]?.string ?? ""
                path = draft.payload["path"]?.string ?? ""
            } else if let sourceURL {
                markdown = sourceURL.absoluteString + "\n\n"
            }
        }
        .task(id: appModel.viewerDID) { await loadPublications() }
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Cancel") { dismiss() }.disabled(isSaving)
            }
            ToolbarItem(placement: .confirmationAction) {
                Button("Save Draft") { Task { await save() } }
                    .disabled(isSaving || (title.isEmpty && markdown.isEmpty) || (sourceURL != nil && publicationURI.isEmpty))
            }
        }
    }

    private func loadPublications() async {
        guard let viewer = appModel.viewerDID else { publications = []; return }
        do {
            let result = try await ArticlePublicationReader(xrpc: appModel.xrpc).publications(viewer: viewer)
            guard !Task.isCancelled, appModel.viewerDID == viewer else { return }
            publications = result
            publicationError = nil
        } catch {
            guard !Task.isCancelled, appModel.viewerDID == viewer else { return }
            publicationError = error.localizedDescription
        }
    }

    private func save() async {
        guard let viewer = appModel.viewerDID else { return }
        isSaving = true
        defer { isSaving = false }
        errorMessage = nil
        do {
            if sourceURL != nil {
                guard publications.contains(where: { $0.id == publicationURI && $0.isExternalEditingSupported }) else {
                    throw SocialWireError.badResponse(String(localized: "Choose one of your publications."))
                }
            }
            let validatedTags = try ArticleTagsField.validated(tags, adding: pendingTag)
            let client = try await appModel.xrpc.personalSpaceClient()
            guard client.did == viewer, appModel.viewerDID == viewer else { return }
            let writer = PrivateArticleDraftWriter(client: client)
            if let draft {
                try await writer.update(draft, mutation: mutationID, timestamp: createdAt,
                                        title: title, markdown: markdown, publicationURI: publicationURI,
                                        excerpt: excerpt, path: path, cover: cover, tags: validatedTags)
            } else {
                try await writer.create(id: draftID, mutation: mutationID, timestamp: createdAt,
                                        title: title, markdown: markdown, publicationURI: publicationURI,
                                        excerpt: excerpt, path: path, cover: cover, tags: validatedTags)
            }
            guard appModel.viewerDID == viewer else { return }
            await onSaved()
            dismiss()
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
