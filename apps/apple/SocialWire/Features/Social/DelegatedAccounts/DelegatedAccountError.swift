import Foundation

enum DelegatedAccountError: LocalizedError, Equatable {
    case personalAccount
    case linkChanged
    case linkedElsewhere
    case accountChanged
    case sessionUnavailable
    case unavailable

    var errorDescription: String? {
        switch self {
        case .personalAccount: "Link a Different Account From Your Personal Account."
        case .linkChanged: "The Delegated Account Link Changed. Reopen Delegated Accounts."
        case .linkedElsewhere: "This Delegated Account Is Linked to Another Personal Account on This Device. Unlink It There First."
        case .accountChanged: "Your Personal Account Changed. Reopen Delegated Accounts."
        case .sessionUnavailable: "The New Delegated Account Session Could Not Be Restored. Try Again."
        case .unavailable: "Delegated Accounts Are Not Available in This Build."
        }
    }
}
