import SwiftUI

/// Interactive navigation-bar title menu for quickly swapping between the personal account
/// and linked delegated accounts on Social Home.
struct HomeAccountSwitcherMenu: View {
    @Bindable var social: SocialEnvironment

    private var activeDelegated: DelegatedAccount? {
        social.activeHomeDelegatedAccount
    }

    private var titleText: String {
        guard let activeDelegated else { return "Home" }
        if let handle = activeDelegated.profile?.handle, !handle.isEmpty {
            return "@\(handle)"
        }
        return activeDelegated.profile?.displayName ?? "Delegated Account"
    }

    var body: some View {
        Menu {
            Picker("Switch Account", selection: $social.selectedHomeAccountDID) {
                Label("Personal Account", systemImage: "person.crop.circle")
                    .tag(String?.none)
                ForEach(social.availableHomeDelegatedAccounts) { account in
                    Text(accountLabel(for: account))
                        .tag(Optional(account.did))
                }
            }
            Divider()
            Button("Hide Switcher", systemImage: "eye.slash") {
                social.showsHomeAccountSwitcher = false
            }
        } label: {
            HStack(spacing: 6) {
                if let activeDelegated {
                    delegatedAvatar(for: activeDelegated)
                }
                Text(titleText)
                    .font(.headline)
                    .lineLimit(1)
                    .truncationMode(.tail)
                Image(systemName: "chevron.down")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.secondary)
            }
            .padding(.horizontal, activeDelegated == nil ? 8 : 10)
            .padding(.vertical, 5)
            .background {
                if activeDelegated != nil {
                    Capsule()
                        .fill(Color.accentColor.opacity(0.14))
                }
            }
            .contentShape(.capsule)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Switch Home Account")
        .accessibilityValue(activeDelegated.map(accountLabel(for:)) ?? "Personal Account")
        .accessibilityIdentifier("social.home.account-switcher")
    }

    private func accountLabel(for account: DelegatedAccount) -> String {
        if let displayName = account.profile?.displayName?.trimmingCharacters(in: .whitespacesAndNewlines),
           !displayName.isEmpty,
           let handle = account.profile?.handle, !handle.isEmpty {
            return "\(displayName) (@\(handle))"
        }
        if let handle = account.profile?.handle, !handle.isEmpty {
            return "@\(handle)"
        }
        return account.did
    }

    @ViewBuilder
    private func delegatedAvatar(for account: DelegatedAccount) -> some View {
        AsyncImage(url: account.profile?.avatar) { image in
            image.resizable().scaledToFill()
        } placeholder: {
            Image(systemName: "person.2.circle.fill")
                .resizable()
                .foregroundStyle(Color.accentColor)
        }
        .frame(width: 20, height: 20)
        .clipShape(.circle)
    }
}
