import Foundation

enum SkejScheduleStatus: String, Codable, CaseIterable {
    case draft, scheduled, blocked, publishing, published, failed, canceled

    var title: LocalizedStringResource {
        switch self {
        case .draft: "Draft"
        case .scheduled: "Scheduled"
        case .blocked: "Blocked"
        case .publishing: "Publishing"
        case .published: "Published"
        case .failed: "Failed"
        case .canceled: "Canceled"
        }
    }

    var systemImage: String {
        switch self {
        case .draft: "doc"
        case .scheduled: "clock"
        case .blocked: "exclamationmark.octagon"
        case .publishing: "arrow.up.circle"
        case .published: "checkmark.circle"
        case .failed: "exclamationmark.triangle"
        case .canceled: "xmark.circle"
        }
    }

    /// Matches web `assertEditable`: only content that hasn't started publishing can change.
    var isEditable: Bool { [.draft, .scheduled, .blocked, .failed].contains(self) }
}
