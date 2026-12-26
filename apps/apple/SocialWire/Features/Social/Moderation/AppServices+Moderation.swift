import Foundation

extension AppServices {
    var relationships: SocialRelationshipStore { postManagement.relationships }

    /// Performs an action as this service's viewer, then updates every loaded post and profile.
    func moderate(_ action: SocialModerationAction) async throws {
        let client = SocialModerationClient(
            viewerDID: try await currentAccountDID(),
            appView: appViewProcedure,
            pds: postPDSProcedure,
            moderation: moderationProcedure
        )
        let blockingURI = try await client.perform(action)
        relationships.confirm(action, blockingURI: blockingURI)
    }
}
