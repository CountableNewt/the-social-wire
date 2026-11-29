import SwiftUI

struct AccountBadgePillView: View {
    let badge: AccountBadgeItem
    let profileStore: AccountBadgeProfileStore

    var body: some View {
        HStack(spacing: 4) {
            AsyncImage(url: profileStore.profile(for: badge.sourceDID)?.avatar) { image in
                image.resizable().scaledToFill()
            } placeholder: {
                Image(systemName: "bookmark")
                    .foregroundStyle(.secondary)
            }
            .frame(width: 16, height: 16)
            .clipShape(.circle)

            Text(profileStore.displayName(for: badge.title, from: badge.sourceDID))
                .lineLimit(1)
        }
        .font(.caption2)
        .padding(.horizontal, 7)
        .padding(.vertical, 4)
        .background(.fill.tertiary, in: .capsule)
        .task(id: badge.sourceDID) {
            await profileStore.load(did: badge.sourceDID)
        }
    }
}
