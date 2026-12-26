import SwiftUI

/// Reads the per-viewer store directly because Settings also opens outside Social.
struct FollowingSettingsSection: View {
    let viewerDID: String

    var body: some View {
        let store = SocialSettingsStore.store(for: viewerDID)
        Section {
            Toggle("Saved Feed Posts", isOn: Binding(
                get: { store.settings.savedFeedPosts },
                set: { enabled in
                    store.settings.savedFeedPosts = enabled
                    try? store.container.mainContext.save()
                }
            ))
        } header: {
            Text("Following")
        } footer: {
            Text("Mix posts from your saved feeds into Following.")
        }
    }
}
