import Feeds
import SwiftUI

/// Keeps hidden content out of the hierarchy, including its media requests and actions.
struct SocialModerationGate<Content: View>: View {
    let uri: String
    let author: TimelineAuthor
    var labels: [TimelineLabel] = []
    @ViewBuilder let content: () -> Content

    @Environment(AppServices.self) private var services
    @State private var revealedKey: String?

    private var decision: SocialModerationDecision? {
        guard let snapshot = services.moderation.snapshot else { return nil }
        let postLabels = services.postManagement.moderationLabels[uri] ?? labels
        let authorLabels = services.postManagement.moderationLabels[author.did] ?? author.labels
        return max(
            snapshot.decision(labels: policyLabels(postLabels), authorDID: author.did),
            snapshot.decision(labels: policyLabels(authorLabels), authorDID: author.did)
        )
    }

    private var revealKey: String {
        let postLabels = services.postManagement.moderationLabels[uri] ?? labels
        let authorLabels = services.postManagement.moderationLabels[author.did] ?? author.labels
        return services.moderation.revision.uuidString + uri + String(describing: postLabels + authorLabels)
    }

    private func policyLabels(_ labels: [TimelineLabel]) -> [SocialModerationSnapshot.Label] {
        labels.map { .init(source: $0.source, value: $0.value, negated: $0.isNegation) }
    }

    var body: some View {
        Group {
            switch decision {
            case .show:
                content()
            case .warn:
                VStack(alignment: .leading, spacing: 8) {
                    Label("Content Warning", systemImage: "exclamationmark.triangle")
                        .foregroundStyle(.secondary)
                    if revealedKey == revealKey {
                        content()
                        Button("Hide Content") { revealedKey = nil }
                    } else {
                        Button("Show Content") { revealedKey = revealKey }
                    }
                }
            case .hide:
                Label("Post Hidden By Moderation Settings", systemImage: "eye.slash")
                    .foregroundStyle(.secondary)
            case nil:
                if let error = services.moderation.errorMessage {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(error).foregroundStyle(.secondary)
                        Button("Retry Moderation Settings") {
                            Task { await services.moderation.refresh(services: services) }
                        }
                    }
                } else {
                    ProgressView("Loading Moderation Settings…")
                }
            }
        }
        .task { await services.moderation.load(services: services) }
        .onChange(of: uri) { _, _ in revealedKey = nil }
        .onChange(of: decision) { _, _ in revealedKey = nil }
    }
}
