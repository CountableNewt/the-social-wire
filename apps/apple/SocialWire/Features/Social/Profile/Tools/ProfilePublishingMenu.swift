import SwiftUI

/// The profile keeps publishing tools reachable without crowding the iPhone toolbar.
struct ProfilePublishingMenu: View {
    @Environment(SocialWireAppModel.self) private var appModel
    @Environment(SocialEnvironment.self) private var social: SocialEnvironment?
    @State private var selectedTool: NewsSidebarTool?
    @State private var showsSchedules = false

    private var tools: [NewsSidebarTool] {
        NewsSidebarTool.allCases.filter { tool in
            switch tool {
            case .articles, .analytics: true
            case .livePost, .contentCalendar: SocialWireAPIEnvironment.toolsFeaturesReleased
            case .livestream: SocialWireAPIEnvironment.streamplaceEnabled
            case .brandAccounts: SocialWireAPIEnvironment.brandAccountsEnabled
            }
        }
    }

    var body: some View {
        Menu("Publishing", systemImage: "square.and.pencil") {
            ForEach(tools) { tool in
                Button(tool.title, systemImage: tool.systemImage) { selectedTool = tool }
            }
            if SocialWireAPIEnvironment.toolsFeaturesReleased {
                Button("Scheduled Posts", systemImage: "clock.arrow.circlepath") { showsSchedules = true }
            }
        }
        .accessibilityIdentifier("profile-publishing")
        .sheet(item: $selectedTool) { tool in
            if let social {
                toolContent(tool)
                    .socialEnvironment(social)
            }
        }
        .sheet(isPresented: $showsSchedules) {
            if let social {
                NavigationStack {
                    ScheduledPostsView()
                        .toolbar { doneButton { showsSchedules = false } }
                }
                .socialEnvironment(social)
            }
        }
    }

    @ViewBuilder
    private func toolContent(_ tool: NewsSidebarTool) -> some View {
        switch tool {
        case .articles:
            PrivateArticleDraftsView()
                .toolbar { doneButton { selectedTool = nil } }
        case .livePost:
            NewLivePostView()
        default:
            NavigationStack {
                Group {
                    switch tool {
                    case .livestream:
                        if let viewer = appModel.viewerDID { MacStreamStudio(viewer: viewer).id(viewer) }
                    case .brandAccounts:
                        DelegatedAccountsView()
                    case .contentCalendar:
                        ContentCalendarView()
                    case .analytics:
                        AnalyticsView()
                    case .articles, .livePost:
                        EmptyView()
                    }
                }
                .toolbar { doneButton { selectedTool = nil } }
            }
        }
    }

    @ToolbarContentBuilder
    private func doneButton(_ action: @escaping () -> Void) -> some ToolbarContent {
        ToolbarItem(placement: .confirmationAction) {
            Button("Done", action: action)
        }
    }
}
