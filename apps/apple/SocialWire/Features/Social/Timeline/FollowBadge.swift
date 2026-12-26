import SwiftUI

struct FollowBadge: View {
    @Environment(\.socialTerms) private var terms
    let isFollowing: Bool

    var body: some View {
        Text(isFollowing ? "\(terms.mutuals)" : "Follows You")
            .font(.caption2.weight(.semibold))
            .foregroundStyle(isFollowing ? Color.accentColor : .secondary)
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .background((isFollowing ? Color.accentColor : .secondary).opacity(0.12), in: .capsule)
            .fixedSize()
    }
}
