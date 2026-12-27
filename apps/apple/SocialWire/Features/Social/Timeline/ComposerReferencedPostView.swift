import Feeds
import SwiftUI

struct ComposerReferencedPostView: View {
    @Environment(\.socialTerms) private var terms
    let title: LocalizedStringResource
    let post: TimelinePost

    @State private var isExpanded = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)

            VStack(alignment: .leading, spacing: 8) {
                if isExpanded {
                    TimelinePostCardView(post: post)
                } else {
                    Text(post.author.displayName ?? post.author.handle)
                        .font(.subheadline.weight(.semibold))
                        .lineLimit(1)
                    Text(post.text)
                        .font(.subheadline)
                        .lineLimit(2)
                }
                Button(isExpanded ? "Show Less" : "Show \(terms.post.rawValue)", systemImage: isExpanded ? "chevron.up" : "chevron.down") {
                    isExpanded.toggle()
                }
                .font(.caption)
                .sensoryFeedback(.selection, trigger: isExpanded)
            }
                .padding(12)
                .background(.fill.quaternary, in: .rect(cornerRadius: 14))
                .overlay {
                    RoundedRectangle(cornerRadius: 14)
                        .stroke(.separator, lineWidth: 0.5)
                }
        }
        .accessibilityElement(children: .contain)
    }
}
