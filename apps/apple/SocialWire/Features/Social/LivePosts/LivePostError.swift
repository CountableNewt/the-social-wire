import Foundation

enum LivePostError: LocalizedError, Equatable {
    case invalidTitle
    case invalidUpdate
    case tooLong
    case ended
    case changedElsewhere
    case updateLimit
    case invalidRecord
    case invalidMedia(String)
    case publicationUnavailable
    case publicationNotEditable
    case articleFormatChanged
    case articleNotAppendable
    case articleChangedElsewhere

    var errorDescription: String? {
        switch self {
        case .invalidTitle: "Choose a Title for the Live Post."
        case .invalidUpdate: "Write a Valid Live Update."
        case .tooLong: "Bluesky Updates Including Event Tags Must Fit 300 Characters and 3,000 Bytes."
        case .ended: "This Live Post Has Ended. Start a New Live Post to Publish More Updates."
        case .changedElsewhere: "This Event Changed Elsewhere. Refresh Before Publishing."
        case .updateLimit: "This Live Event Has Reached Its 500-Update Limit."
        case .invalidRecord: "This Live Event Couldn’t Be Read."
        case .invalidMedia(let message): message
        case .publicationUnavailable: "The Event Publication Is Unavailable."
        case .publicationNotEditable: "pckt Does Not Support External Editors."
        case .articleFormatChanged: "The Article’s Native Format Changed. Refresh Before Adding an Update."
        case .articleNotAppendable: "This Article’s Content Can’t Be Appended Safely."
        case .articleChangedElsewhere: "The Article Changed Outside This Event. Refresh and Reconcile It Before Publishing."
        }
    }
}
