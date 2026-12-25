import SwiftUI

/// Tells the viewer they muted or blocked this account and lets them reverse it.
struct SocialAccountStatusBanner: View {
    let did: String

    @Environment(AppServices.self) private var services
    @State private var model = SocialModerationMenuModel()

    var body: some View {
        let relationship = services.relationships.relationship(with: did)
        // The dialogs must outlive the row so a failed request can still be reported.
        VStack(spacing: 0) {
            if relationship.isBlocked {
                row(
                    relationship.isBlockedByList ? "You Blocked This Account by List." : "You Blocked This Account.",
                    systemImage: "nosign",
                    actionTitle: "Unblock",
                    action: relationship.isBlockedByList
                        ? nil
                        : relationship.blockingURI.map { .unblockAccount(did: did, blockingURI: $0) }
                )
            } else if relationship.isMuted {
                row(
                    relationship.isMutedByList ? "You Muted This Account by List." : "You Muted This Account.",
                    systemImage: "speaker.slash",
                    actionTitle: "Unmute",
                    action: relationship.isMutedByList ? nil : .unmuteAccount(did: did)
                )
            }
        }
        .socialModerationDialogs(model)
    }

    private func row(
        _ title: LocalizedStringKey,
        systemImage: String,
        actionTitle: LocalizedStringKey,
        action: SocialModerationAction?
    ) -> some View {
        HStack(spacing: 12) {
            Label(title, systemImage: systemImage)
                .font(.subheadline)
                .foregroundStyle(.secondary)
            Spacer(minLength: 8)
            if let action {
                Button(actionTitle) { Task { await model.perform(action, services: services) } }
                    .buttonStyle(.bordered)
                    .disabled(model.isPerforming)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(.fill.quaternary, in: .rect(cornerRadius: 12))
        .padding(.horizontal)
        .padding(.vertical, 8)
    }
}
