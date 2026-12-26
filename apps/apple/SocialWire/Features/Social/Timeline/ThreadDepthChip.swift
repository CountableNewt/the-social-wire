import SwiftUI

struct ThreadDepthChip: View {
    @Environment(\.socialTerms) private var terms
    let position: Int
    let total: Int

    var body: some View {
        Text("\(position)/\(total)")
            .font(.caption.weight(.medium))
            .foregroundStyle(.secondary)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(.quaternary, in: .capsule)
            .accessibilityLabel("\(terms.post.rawValue) \(position) of \(total) in thread")
    }
}
