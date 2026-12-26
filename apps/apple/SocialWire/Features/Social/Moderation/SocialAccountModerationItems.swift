import SwiftUI

/// Mute, block, and report menu items for another account.
struct SocialAccountModerationItems: View {
    let did: String
    let handle: String?
    var post: SocialReportSubject?
    let model: SocialModerationMenuModel

    @Environment(AppServices.self) private var services

    var body: some View {
        let relationship = services.relationships.relationship(with: did)

        Button(muteTitle(relationship), systemImage: relationship.isMuted ? "speaker.wave.2" : "speaker.slash") {
            perform(relationship.isMuted ? .unmuteAccount(did: did) : .muteAccount(did: did))
        }
        .disabled(relationship.isMutedByList)

        if relationship.isBlockedByList {
            Button("Blocked by List", systemImage: "nosign") {}
                .disabled(true)
        } else if let blockingURI = relationship.blockingURI {
            Button("Unblock Account", systemImage: "nosign") {
                perform(.unblockAccount(did: did, blockingURI: blockingURI))
            }
        } else {
            Button("Block Account", systemImage: "nosign", role: .destructive) {
                model.blockTarget = .init(did: did, handle: handle)
            }
        }

        if let post {
            Button("Report Post", systemImage: "flag", role: .destructive) { model.reportSubject = post }
        }
        Button("Report Account", systemImage: "person.crop.circle.badge.exclamationmark", role: .destructive) {
            model.reportSubject = .account(did: did)
        }
    }

    private func muteTitle(_ relationship: SocialRelationship) -> LocalizedStringKey {
        if relationship.isMutedByList { return "Muted by List" }
        return relationship.isMuted ? "Unmute Account" : "Mute Account"
    }

    private func perform(_ action: SocialModerationAction) {
        Task { await model.perform(action, services: services) }
    }
}
