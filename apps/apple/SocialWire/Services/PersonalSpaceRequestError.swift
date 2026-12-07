import Foundation

struct PersonalSpaceRequestError: LocalizedError, Sendable {
    let status: Int
    let code: String
    var message: String? = nil

    var errorDescription: String? {
        if ["AuthRequired", "AuthenticationRequired", "InsufficientScope", "CleanupPermissionRequired"].contains(code) {
            return "Sign Out And Sign In Again To Enable Personal Spaces."
        }
        return "Personal Space Request Failed. Please Try Again."
    }

    var isUnsupported: Bool { ATProtoOAuthService.isUnsupportedSpacesResponse(status: status, code: code, message: message) }
    func isMissing(_ codes: Set<String>) -> Bool { [400, 404].contains(status) && codes.contains(code) }
}
