import SwiftUI

enum MacPublishingTool: String, CaseIterable, Codable {
    case articles = "Articles"
    case calendar = "Content Calendar"
    case schedules = "Scheduled Posts"
    case livestream = "Livestream"
    case accounts = "Delegated Accounts"
    case analytics = "Analytics"

    var isAvailable: Bool {
        switch self {
        case .livestream: SocialWireAPIEnvironment.streamplaceEnabled
        case .accounts: SocialWireAPIEnvironment.brandAccountsEnabled
        case .calendar, .schedules: SocialWireAPIEnvironment.toolsFeaturesReleased
        case .articles, .analytics: true
        }
    }

    @MainActor @ViewBuilder
    func workspace(for viewer: String) -> some View {
        switch self {
        case .articles: PrivateArticleDraftsView()
        case .calendar: NavigationStack { ContentCalendarView() }
        case .schedules: NavigationStack { ScheduledPostsView() }
        case .livestream: NavigationStack { MacStreamStudio(viewer: viewer) }
        case .accounts: NavigationStack { DelegatedAccountsView() }
        case .analytics: NavigationStack { AnalyticsView() }
        }
    }
}
