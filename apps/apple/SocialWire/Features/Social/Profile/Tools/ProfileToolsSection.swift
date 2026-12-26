import SwiftUI

/// Publishing tools on the personal Profile: delegated accounts, the content calendar, and
/// scheduled posts. Each row stays behind its native release gate, matching web.
struct ProfileToolsSection: View {
    @Environment(SocialEnvironment.self) private var social: SocialEnvironment?

    private var showsDelegatedAccounts: Bool { DelegatedAccountsModel.isEnabled && social != nil }
    private var showsSchedulingTools: Bool { SocialWireAPIEnvironment.toolsFeaturesReleased && social != nil }

    var body: some View {
        if let social, showsDelegatedAccounts || showsSchedulingTools {
            Section("Publishing") {
#if os(iOS)
                NavigationLink {
                    PrivateArticleDraftsView()
                } label: {
                    Label("Articles", systemImage: "square.and.pencil")
                }
#endif
                if showsDelegatedAccounts {
                    NavigationLink {
                        DelegatedAccountsView()
                            .socialEnvironment(social)
                    } label: {
                        Label(NewsSidebarTool.brandAccounts.title, systemImage: NewsSidebarTool.brandAccounts.systemImage)
                    }
                }
                if showsSchedulingTools {
                    NavigationLink {
                        ContentCalendarView()
                            .socialEnvironment(social)
                    } label: {
                        Label(NewsSidebarTool.contentCalendar.title, systemImage: NewsSidebarTool.contentCalendar.systemImage)
                    }
                    NavigationLink {
                        ScheduledPostsView()
                            .socialEnvironment(social)
                    } label: {
                        Label("Scheduled \(social.terminology.posts)", systemImage: "clock.arrow.circlepath")
                    }
                }
            }
        }
    }
}
