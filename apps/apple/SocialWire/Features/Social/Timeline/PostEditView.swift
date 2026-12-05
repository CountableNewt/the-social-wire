import Feeds
import SwiftUI

struct PostEditView: View {
    let post: TimelinePost
    let viewerDID: String
    let accountCreatedAt: Date?
    @Environment(SocialWireAppModel.self) private var appModel
    @Environment(AppServices.self) private var services
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var editorID = UUID()
    @State private var mentions: [String: String] = [:]
    @FocusState private var focusedID: UUID?
    @State private var pending = false
    @State private var confirmsSave = false
    @State private var error: String?
    @State private var succeeded = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    MentionComposerField(prompt: "Post Text", text: $text, resolvedMentions: mentions, focus: $focusedID, draftID: editorID) { handle, did in
                        mentions[handle] = did
                    }
                    Text("\(text.count)/300").font(.caption).foregroundStyle(.secondary)
                }
                Section {
                    Text("You can edit text once within five minutes of posting. Media and alt text stay the same. The original text remains visible in edit history.")
                    Text("Saving resets likes, reposts, and replies.").foregroundStyle(.orange)
                }
                if let error { Section {
                    Text(error).foregroundStyle(.red)
                    Button("Sign In Again") { Task { _ = await appModel.reauthorizeSocialSession() } }
                } }
            }
            .navigationTitle("Edit Post")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(pending) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(pending ? "Saving…" : "Save") { confirmsSave = true }
                        .disabled(pending || text == post.text || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || text.count > 300)
                }
            }
            .alert("Save Changes?", isPresented: $confirmsSave) {
                Button("Save Changes", role: .destructive) { Task { await save() } }
                Button("Cancel", role: .cancel) { }
            } message: { Text("Likes, reposts, and replies will reset. Your original text remains visible in edit history.") }
            .interactiveDismissDisabled(pending)
            .sensoryFeedback(.success, trigger: succeeded)
            .onAppear { text = post.text }
        }
    }

    private func save() async {
        guard !pending else { return }
        pending = true
        defer { pending = false }
        do {
            let client = PostManagementClient(did: viewerDID, query: services.postPDSRequest, procedure: services.postPDSProcedure, appViewQuery: services.appViewRequest)
            let edit = try await client.edit(post, text: text, accountCreatedAt: accountCreatedAt)
            services.postManagement.markEdited(post.uri, edit: edit)
            succeeded = true
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}
