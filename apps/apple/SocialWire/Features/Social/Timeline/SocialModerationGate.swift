import Feeds
import SwiftUI

/// Keeps hidden content out of the hierarchy, including its media requests and actions.
struct SocialModerationGate<Content: View>: View {
    let uri: String
    let author: TimelineAuthor
    var labels: [TimelineLabel] = []
    /// Threads and quotes explain a withheld post; feeds omit it.
    var explainsWithheldAuthor = false
    @ViewBuilder let content: () -> Content

    @Environment(AppServices.self) private var services
    @Environment(\.openedProfileDID) private var openedProfileDID
    @State private var revealedKey: String?
    @State private var revealsMutedAuthor = false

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
        let relationship = services.relationships.relationship(with: author.did)
        Group {
            if relationship.isBlocked {
                if explainsWithheldAuthor {
                    Label("Post From a Blocked Account", systemImage: "nosign").foregroundStyle(.secondary)
                }
            } else if relationship.isMuted, author.did != openedProfileDID {
                if explainsWithheldAuthor {
                    VStack(alignment: .leading, spacing: 8) {
                        SocialContentWarningDisclosure(isRevealed: revealsMutedAuthor, title: "Muted Account") {
                            revealsMutedAuthor.toggle()
                        }
                        if revealsMutedAuthor { labeledContent }
                    }
                }
            } else {
                labeledContent
            }
        }
        .task { await services.moderation.load(services: services) }
        .onChange(of: uri) { _, _ in
            revealedKey = nil
            revealsMutedAuthor = false
        }
        .onChange(of: decision) { _, _ in revealedKey = nil }
    }

    @ViewBuilder
    private var labeledContent: some View {
        switch decision {
        case .show:
            content()
        case .warn:
            VStack(alignment: .leading, spacing: 8) {
                SocialContentWarningDisclosure(isRevealed: revealedKey == revealKey) {
                    revealedKey = revealedKey == revealKey ? nil : revealKey
                }
                if revealedKey == revealKey {
                    content()
                }
            }
        case .hide:
            EmptyView()
        case nil:
            if let error = services.moderation.errorMessage {
                VStack(alignment: .leading, spacing: 8) {
                    Text(error).foregroundStyle(.secondary)
                    Button("Retry Moderation Settings") {
                        Task { await services.moderation.refresh(services: services) }
                    }
                }
            } else {
                EmptyView()
            }
        }
    }
}
