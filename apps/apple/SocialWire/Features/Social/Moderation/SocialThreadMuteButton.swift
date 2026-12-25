import SwiftUI

/// Muting a thread stops its notifications; its posts stay visible.
struct SocialThreadMuteButton: View {
    let rootURI: String
    let model: SocialModerationMenuModel

    @Environment(AppServices.self) private var services

    var body: some View {
        let isMuted = services.relationships.isThreadMuted(rootURI: rootURI)
        Button(isMuted ? "Unmute Thread" : "Mute Thread", systemImage: isMuted ? "bell" : "bell.slash") {
            Task {
                await model.perform(
                    isMuted ? .unmuteThread(rootURI: rootURI) : .muteThread(rootURI: rootURI),
                    services: services
                )
            }
        }
    }
}
