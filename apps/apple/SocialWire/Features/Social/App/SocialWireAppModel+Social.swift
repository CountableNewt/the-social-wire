import Foundation

extension SocialWireAppModel {
    /// Re-runs OAuth for the signed-in account so a token missing newly declared Social scopes
    /// is replaced. Returns whether the account is signed in again without an error.
    func reauthorizeSocialSession() async -> Bool {
        guard let did = viewerDID else { return false }
        await signIn(handle: did)
        return errorMessage == nil && viewerDID == did
    }
}
