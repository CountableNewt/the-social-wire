import SwiftUI

struct ModeratedAccountRow: View {
    let account: ModeratedAccount
    let actionTitle: LocalizedStringKey
    let action: (() -> Void)?

    var body: some View {
        HStack(spacing: 10) {
            AsyncImage(url: account.avatar) { image in
                image.resizable().scaledToFill()
            } placeholder: {
                Image(systemName: "person.crop.circle.fill")
                    .resizable()
                    .foregroundStyle(.secondary)
            }
            .frame(width: 36, height: 36)
            .clipShape(.circle)
            .accessibilityHidden(true)

            VStack(alignment: .leading, spacing: 1) {
                Text(account.name).lineLimit(1)
                Text(verbatim: "@\(account.handle)")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            if let action {
                Button(actionTitle, action: action)
                    .buttonStyle(.bordered)
                    .accessibilityHint(Text(verbatim: "@\(account.handle)"))
            }
        }
    }
}
