import SwiftUI

/// Keyboard-accessory switcher for who a post is published as: the personal account or a
/// linked delegated account. Hidden when no delegated accounts are linked.
struct ComposerAccountMenu: View {
    @Environment(DelegatedAccountsModel.self) private var delegatedAccounts
    @Binding var selectedDID: String?

    private var selected: DelegatedAccount? {
        delegatedAccounts.accounts.first { $0.did == selectedDID }
    }

    var body: some View {
        if DelegatedAccountsModel.isEnabled, !delegatedAccounts.accounts.isEmpty {
            Menu {
                Picker("Post As", selection: $selectedDID) {
                    Label("Personal Account", systemImage: "person.crop.circle").tag(String?.none)
                    ForEach(delegatedAccounts.accounts.filter(\.isSignedIn)) { account in
                        Text(account.profile?.title ?? account.did).tag(Optional(account.did))
                    }
                }
            } label: {
                avatar
                    .frame(width: 28, height: 28)
                    .clipShape(.circle)
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(.rect)
            }
            .accessibilityLabel("Post As")
            .accessibilityValue(selected?.profile?.title ?? "Personal Account")
            .sensoryFeedback(.selection, trigger: selectedDID)
        }
    }

    @ViewBuilder
    private var avatar: some View {
        if let selected {
            AsyncImage(url: selected.profile?.avatar) { image in
                image.resizable().scaledToFill()
            } placeholder: {
                Image(systemName: "person.2.circle.fill").resizable()
            }
        } else {
            ViewerProfileAvatar(size: 28)
        }
    }
}
