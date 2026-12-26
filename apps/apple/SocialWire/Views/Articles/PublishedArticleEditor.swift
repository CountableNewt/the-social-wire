import SwiftUI

struct PublishedArticleEditor: View {
    let article: PublishedArticle
    let save: (PublishedArticleEdit) async throws -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var edit: PublishedArticleEdit
    @State private var isSaving = false
    @State private var failure: String?

    init(article: PublishedArticle, save: @escaping (PublishedArticleEdit) async throws -> Void) {
        self.article = article
        self.save = save
        _edit = State(initialValue: PublishedArticleEdit(article))
    }

    var body: some View {
        NavigationStack {
            Form {
                LabeledContent("Publication", value: article.publicationName)
                TextField("Title", text: $edit.title)
                TextField("Excerpt", text: $edit.excerpt, axis: .vertical).lineLimit(2...6)
                TextField("Path", text: $edit.path)
                TextField("Tags", text: $edit.tags, prompt: Text("Comma-separated tags"))
                if let markdown = Binding($edit.markdown) {
                    Section("Markdown") {
                        TextEditor(text: markdown)
                            .font(.body.monospaced())
                            .frame(minHeight: 230)
                            .accessibilityLabel("Article Markdown")
                    }
                } else {
                    Text("The original article body will be preserved. Edit it in the publisher’s editor.")
                        .foregroundStyle(.secondary)
                }
                if let failure { Text(failure).foregroundStyle(.red) }
            }
            .formStyle(.grouped)
            .disabled(isSaving)
            .navigationTitle("Edit Published Article")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }.disabled(isSaving)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isSaving ? "Saving…" : "Save Changes") {
                        isSaving = true
                        failure = nil
                        Task {
                            defer { isSaving = false }
                            do { try await save(edit) }
                            catch { failure = error.localizedDescription }
                        }
                    }
                    .disabled(isSaving || edit == PublishedArticleEdit(article))
                }
            }
        }
        .interactiveDismissDisabled(true)
        #if os(macOS)
        .frame(minWidth: 560, minHeight: edit.markdown == nil ? 390 : 600)
#endif
    }
}
