import SwiftUI

/// Injects one viewer's Social environment and Quill's settings store into a subtree.
struct SocialEnvironmentModifier: ViewModifier {
    let environment: SocialEnvironment

    func body(content: Content) -> some View {
        content
            .environment(environment)
            // The post or profile that asked for a mute or block is often gone once it succeeds.
            .sensoryFeedback(.success, trigger: environment.services.relationships.confirmedActions)
            .environment(\.socialTerms, environment.terminology)
            .environment(environment.services)
            .environment(environment.router)
            .environment(environment.feeds)
            .environment(environment.pinnedFeeds)
            .environment(environment.threadPositions)
            .environment(environment.delegatedAccounts)
            .environment(environment.scheduling)
            .environment(environment.livePosts)
            .modelContainer(SocialSettingsStore.container)
            .readsLayoutTier()
            .readsReservedRegions()
    }
}

extension View {
    func socialEnvironment(_ environment: SocialEnvironment) -> some View {
        modifier(SocialEnvironmentModifier(environment: environment))
    }
}
