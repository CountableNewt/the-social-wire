import Foundation

enum SkejSchedulingError: LocalizedError, Equatable {
    case needsConnection
    case unavailable(code: String, status: Int)
    case invalidResponse
    case tooSoon
    case notQuarterHour
    case notEditable
    case invalidText

    var errorDescription: String? {
        switch self {
        case .needsConnection: "Connect This Account to Enable Scheduling."
        case .unavailable: "Skej Could Not Complete This Request. Please Try Again."
        case .invalidResponse: "Skej Returned an Invalid Content Calendar."
        case .tooSoon: "Choose a Time At Least One Minute From Now."
        case .notQuarterHour: "Choose a Quarter-Hour Time (:00, :15, :30, or :45)."
        case .notEditable: "This Scheduled Content Can No Longer Be Changed."
        case .invalidText: "Posts Must Contain 1–300 Characters and At Most 3,000 UTF-8 Bytes."
        }
    }

    /// Skej reports a missing scheduling grant as `AccountNeedsReauth`.
    static func from(code: String, status: Int) -> SkejSchedulingError {
        code.lowercased().filter(\.isLetter) == "accountneedsreauth" ? .needsConnection : .unavailable(code: code, status: status)
    }
}
