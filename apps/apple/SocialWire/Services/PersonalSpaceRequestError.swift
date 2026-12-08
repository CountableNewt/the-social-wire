import Foundation

struct PersonalSpaceRequestError: LocalizedError, Sendable {
    let status: Int
    let code: String
    var message: String? = nil
    var skyreader = false

    private var signInRequired: Bool {
        ["AuthRequired", "AuthenticationRequired", "InsufficientScope", "CleanupPermissionRequired"].contains(code)
    }

    var accountCheckDescription: String {
        let result = "\(code) (HTTP \(status))"
        if signInRequired { return "Sign out and sign in again to restore account access. \(result)." }
        return "Your account service returned \(result). Please try again."
    }

    var errorDescription: String? {
        if skyreader {
            if [401, 403].contains(status) || ["InsufficientScope", "NotAuthorized", "RepoNotFound"].contains(code) {
                return "Sign in again and allow access to your Skyreader feed list."
            }
            if isUnsupported { return "Your account service does not support a private Skyreader feed list." }
            return "Your account service could not complete the Skyreader request (\(code), HTTP \(status))."
        }
        if signInRequired {
            return "Sign Out And Sign In Again To Enable Personal Spaces."
        }
        return "Personal Space Request Failed. Please Try Again."
    }

    var isUnsupported: Bool { ATProtoOAuthService.isUnsupportedSpacesResponse(status: status, code: code, message: message) }
    func isMissing(_ codes: Set<String>) -> Bool { [400, 404].contains(status) && codes.contains(code) }
}
