import SwiftUI

struct ModeratedAccountsView: View {
    @Environment(AppServices.self) private var services
    @State private var model: ModeratedAccountsModel
    @State private var moderation = SocialModerationMenuModel()

    init(list: ModeratedAccountList) {
        _model = State(initialValue: ModeratedAccountsModel(list: list))
    }

    var body: some View {
        List {
            ForEach(model.accounts) { account in
                ModeratedAccountRow(
                    account: account,
                    actionTitle: model.list == .muted ? "Unmute" : "Unblock",
                    action: model.reversal(for: account).map { action in
                        { reverse(action, for: account) }
                    }
                )
                .disabled(moderation.isPerforming)
            }
            if model.didFail, !model.accounts.isEmpty {
                Button("Try Again") { Task { await model.loadMore(request: services.appViewRequest) } }
            } else if let cursor = model.cursor {
                ProgressView()
                    .frame(maxWidth: .infinity)
                    .task(id: cursor) { await model.loadMore(request: services.appViewRequest) }
            }
        }
        .overlay { emptyState }
        .refreshable { await model.refresh(request: services.appViewRequest) }
        .navigationTitle(Text(model.list.title))
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .socialModerationDialogs(moderation)
        .task { await model.load(request: services.appViewRequest) }
    }

    @ViewBuilder
    private var emptyState: some View {
        if model.accounts.isEmpty, model.cursor == nil || model.didFail {
            if model.didFail {
                ContentUnavailableView {
                    Label("Accounts Unavailable", systemImage: "wifi.exclamationmark")
                } actions: {
                    Button("Try Again") { Task { await model.refresh(request: services.appViewRequest) } }
                        .buttonStyle(.borderedProminent)
                }
            } else if model.isLoading {
                ProgressView()
            } else {
                ContentUnavailableView(
                    model.list == .muted ? "No Muted Accounts" : "No Blocked Accounts",
                    systemImage: model.list.systemImage
                )
            }
        }
    }

    private func reverse(_ action: SocialModerationAction, for account: ModeratedAccount) {
        Task {
            if await moderation.perform(action, services: services) { model.remove(account) }
        }
    }
}
