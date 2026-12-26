import SwiftUI

/// Manage Bluesky accounts you can post as without switching your personal account.
struct DelegatedAccountsView: View {
    @Environment(DelegatedAccountsModel.self) private var model
    @State private var showsLink = false
    @State private var editingAccount: DelegatedAccount?
    @State private var pendingUnlink: DelegatedAccount?
    @State private var unlinkCount = 0
    @State private var saveCount = 0

    var body: some View {
        List {
            if model.accounts.isEmpty {
                ContentUnavailableView(
                    "No Delegated Accounts Linked Yet",
                    systemImage: "person.2",
                    description: Text("Link a Bluesky account to compose, like, and repost as it.")
                )
                .listRowBackground(Color.clear)
            } else {
                Section {
                    ForEach(model.accounts) { account in
                        HStack(spacing: 12) {
                            DelegatedAccountRow(account: account)
                            Spacer(minLength: 8)
                            Button("Edit Profile") {
                                editingAccount = account
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                            .disabled(!account.isSignedIn || model.isLinking)
                            .accessibilityIdentifier("delegated-edit-profile-\(account.did)")
                        }
                        .swipeActions {
                            Button("Unlink", systemImage: "person.badge.minus", role: .destructive) {
                                pendingUnlink = account
                            }
                        }
                        .contextMenu {
                            Button("Edit Profile", systemImage: "pencil") {
                                editingAccount = account
                            }
                            .disabled(!account.isSignedIn || model.isLinking)
                            Button("Reauthorize Account", systemImage: "person.badge.key") {
                                Task { _ = await model.reauthorize(account) }
                            }
                            .disabled(model.isLinking)
                            Button("Unlink Account", systemImage: "person.badge.minus", role: .destructive) {
                                pendingUnlink = account
                            }
                        }
                    }
                } footer: {
                    Text("Choose a posting account for each post in the composer.")
                }
            }
            if let message = model.errorMessage, !showsLink {
                Text(message).foregroundStyle(.red)
            }
        }
        .navigationTitle("Delegated Accounts")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("Link Account", systemImage: "plus") { showsLink = true }
            }
        }
        .sheet(isPresented: $showsLink) {
            LinkDelegatedAccountView()
        }
        .sheet(item: $editingAccount) { account in
            EditProfileView(
                target: .delegated(account: account, model: model),
                subtitle: account.profile.map { "@\($0.handle)" } ?? account.did
            ) { record in
                if let pdsURL = account.auth.session?.pdsURL, account.profile != nil {
                    account.applySavedProfile(record, pdsURL: pdsURL)
                } else {
                    Task { await account.loadProfile() }
                }
                saveCount += 1
            }
        }
        .onChange(of: model.accounts.map(\.record)) { _, records in
            if let editingAccount, !records.contains(editingAccount.record) {
                self.editingAccount = nil
            }
        }
        .confirmationDialog(
            "Unlink Delegated Account?",
            isPresented: Binding(get: { pendingUnlink != nil }, set: { if !$0 { pendingUnlink = nil } }),
            titleVisibility: .visible,
            presenting: pendingUnlink
        ) { account in
            Button("Unlink Account", role: .destructive) {
                Task {
                    await model.unlink(account)
                    unlinkCount += 1
                }
            }
        } message: { account in
            Text("This removes \(account.profile.map { "@\($0.handle)" } ?? "the account")’s session from this device and revokes that authorization. Your personal account stays signed in.")
        }
        .sensoryFeedback(.success, trigger: unlinkCount)
        .sensoryFeedback(.success, trigger: saveCount)
        .task { await model.restore() }
    }
}
