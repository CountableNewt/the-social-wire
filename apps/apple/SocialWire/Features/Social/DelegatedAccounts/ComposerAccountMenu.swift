import SwiftUI

/// Selects the author of one draft in the composer.
struct ComposerAccountMenu: View {
    @Environment(DelegatedAccountsModel.self) private var delegatedAccounts
    @Binding var selectedDID: String?

    private var selected: DelegatedAccount? {
        delegatedAccounts.accounts.first { $0.did == selectedDID }
    }

    var body: some View {
        if DelegatedAccountsModel.isEnabled {
            Menu {
                Picker("Post As", selection: $selectedDID) {
                    Label("Personal Account", systemImage: "person.crop.circle").tag(String?.none)
                    ForEach(delegatedAccounts.accounts.filter(\.isSignedIn)) { account in
                        Text(account.profile?.title ?? account.did).tag(Optional(account.did))
                    }
                }
            } label: {
                HStack {
                    avatar.frame(width: 28, height: 28).clipShape(.circle)
                    Text(selected?.profile?.title ?? selectedDID ?? "Personal Account")
                    Image(systemName: "chevron.down").font(.caption)
                }
                .frame(minHeight: 44)
                .contentShape(.rect)
            }
            .accessibilityLabel("Post As")
            .accessibilityValue(selected?.profile?.title ?? selectedDID ?? "Personal Account")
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
