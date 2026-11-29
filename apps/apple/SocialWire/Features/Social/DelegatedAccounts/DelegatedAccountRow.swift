import SwiftUI

struct DelegatedAccountRow: View {
    let account: DelegatedAccount

    var body: some View {
        HStack(spacing: 12) {
            AsyncImage(url: account.profile?.avatar) { image in
                image.resizable().scaledToFill()
            } placeholder: {
                Image(systemName: "person.crop.circle.fill").resizable().foregroundStyle(.secondary)
            }
            .frame(width: 40, height: 40)
            .clipShape(.circle)

            VStack(alignment: .leading, spacing: 2) {
                Text(account.profile?.displayName ?? account.profile.map { "@\($0.handle)" } ?? "Linked Delegated Account")
                    .font(.headline)
                    .lineLimit(1)
                Text(account.isSignedIn
                     ? (account.profile.map { "@\($0.handle)" } ?? account.did)
                     : "Sign-In Expired")
                    .font(.subheadline)
                    .foregroundStyle(account.isSignedIn ? Color.secondary : Color.orange)
                    .lineLimit(1)
            }
        }
        .accessibilityElement(children: .combine)
    }
}
