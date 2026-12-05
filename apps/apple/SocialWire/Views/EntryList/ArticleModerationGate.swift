import SwiftUI

struct ArticleModerationGate<Content: View>: View {
    let id: String
    let labels: [String]?
    @ViewBuilder let content: () -> Content
    @Environment(SocialWireAppModel.self) private var appModel
    @State private var revealedKey: String?

    private var preferences: [String: String]? { appModel.preferencesFromGateway?.articleLabelPreferences }
    private var decision: ArticleLabelVisibility {
        .decision(labels: labels, preferences: preferences)
    }
    private var revealKey: String {
        id + String(describing: labels) + String(describing: preferences?.sorted { $0.key < $1.key })
    }

    var body: some View {
        switch decision {
        case .show:
            content()
        case .hide:
            Label("Article Hidden By Moderation Settings", systemImage: "eye.slash")
                .foregroundStyle(.secondary)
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
        }
    }
}
