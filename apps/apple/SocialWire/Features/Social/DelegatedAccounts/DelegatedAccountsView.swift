import SwiftUI

/// Manage Bluesky accounts you can post as without switching your personal account.
struct DelegatedAccountsView: View {
    @Environment(DelegatedAccountsModel.self) private var model
    @State private var showsLink = false
    @State private var pendingUnlink: DelegatedAccount?
    @State private var unlinkCount = 0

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
                        DelegatedAccountRow(account: account)
                            .swipeActions {
                                Button("Unlink", systemImage: "person.badge.minus", role: .destructive) {
                                    pendingUnlink = account
                                }
                            }
                            .contextMenu {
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
                    Text("Choose a delegated account from the composer’s keyboard bar.")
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
        .task { await model.restore() }
    }
}
