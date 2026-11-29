import SwiftUI

/// Authorizes another Bluesky account in its own login flow. The personal account stays signed in.
struct LinkDelegatedAccountView: View {
    @Environment(DelegatedAccountsModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var handle = ""
    @State private var didLink = false
    @FocusState private var isFocused: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("brand.bsky.social", text: $handle)
                        .textContentType(.username)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.emailAddress)
                        .focused($isFocused)
                        .submitLabel(.go)
                        .onSubmit(authorize)
                } header: {
                    Text("Handle or DID")
                } footer: {
                    Text("Authorize the delegated account in the login flow. It can only compose, like, and repost. Your personal account will stay signed in.")
                }
                if let error = model.errorMessage {
                    Section { Text(error).foregroundStyle(.red) }
                }
            }
            .navigationTitle("Link Delegated Account")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }.disabled(model.isLinking)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(model.isLinking ? "Authorizing…" : "Authorize Account", action: authorize)
                        .disabled(model.isLinking || handle.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .interactiveDismissDisabled(model.isLinking)
            .sensoryFeedback(.success, trigger: didLink)
            .onAppear {
                model.errorMessage = nil
                isFocused = true
            }
        }
    }

    private func authorize() {
        guard !model.isLinking else { return }
        Task {
            if await model.link(handle: handle) {
                didLink = true
                dismiss()
            }
        }
    }
}
