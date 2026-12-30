import Navigation
import SwiftUI

/// Displays `› [Topic]` inline after a root post's author in a teal capsule,
/// linking to the topic's page.
struct PostTopicBadgeView: View {
    let topic: EuroskyTopicTag.Parsed

    var body: some View {
        RouteLink(route: .hashtag(EuroskyTopicTag.routePayload(for: topic.display))) {
            HStack(spacing: 4) {
                Image(systemName: "chevron.right")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.tertiary)
                    .accessibilityHidden(true)
                Text(verbatim: topic.display)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.teal)
                    .lineLimit(1)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 2)
                    .background(Color.teal.opacity(0.16), in: .capsule)
                    .overlay {
                        Capsule().stroke(Color.teal.opacity(0.45), lineWidth: 1)
                    }
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Topic: \(topic.display)")
        .accessibilityHint("Opens the topic page")
    }
}
