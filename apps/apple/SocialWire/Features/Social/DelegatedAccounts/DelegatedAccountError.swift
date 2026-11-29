import Foundation

enum DelegatedAccountError: LocalizedError, Equatable {
    case personalAccount
    case linkedElsewhere
    case accountChanged
    case unavailable

    var errorDescription: String? {
        switch self {
        case .personalAccount: "Link a Different Account From Your Personal Account."
        case .linkedElsewhere: "This Delegated Account Is Linked to Another Personal Account on This Device. Unlink It There First."
        case .accountChanged: "Your Personal Account Changed. Reopen Delegated Accounts."
        case .unavailable: "Delegated Accounts Are Not Available in This Build."
        }
    }
}
