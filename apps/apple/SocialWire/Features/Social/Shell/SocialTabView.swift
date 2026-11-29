import Navigation
import SwiftUI

/// The Social tab: Feeds at the root, with Notifications, Explore, Bookmarks, and Lists
/// reachable from the top bar. Each section keeps its own navigation path, so switching
/// sections and coming back returns to the same place.
struct SocialTabView: View {
    @Binding var isProfilePresented: Bool
    @Environment(SocialEnvironment.self) private var social
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        @Bindable var social = social
        let stack = social.stack(for: social.selectedSection)
        @Bindable var navigation = stack

        return NavigationStack(path: $navigation.path) {
            root(for: social.selectedSection)
                .environment(\.routeNavigator, RouteNavigator(stack: stack, mode: .select))
                .navigationDestination(for: Route.self) { route in
                    RouteDestinationView(route: route)
                        .environment(\.routeNavigator, RouteNavigator(stack: stack, mode: .push))
                }
                .toolbar {
                    SocialTopBar(
                        selection: $social.selectedSection,
                        isProfilePresented: $isProfilePresented,
                        unreadNotifications: social.services.notificationBadge.unreadCount
                    )
                }
        }
        .id(social.selectedSection)
        .sensoryFeedback(.selection, trigger: social.selectedSection)
        .task { await social.pinnedFeeds.load() }
        .task { await social.services.currentProfile.load() }
        .task { await social.delegatedAccounts.restore() }
        .task(id: social.selectedSection) { await social.services.notificationBadge.refresh() }
        .onChange(of: scenePhase) { _, phase in
            guard phase == .active else { return }
            Task { await social.services.notificationBadge.refresh() }
        }
    }

    @ViewBuilder
    private func root(for section: SocialSection) -> some View {
        switch section {
        case .feeds: HomeTimelineView()
        case .notifications: NotificationsView()
        case .explore: ExploreView()
        case .bookmarks: BookmarksView()
        case .lists: SocialListsView()
        }
    }
}
