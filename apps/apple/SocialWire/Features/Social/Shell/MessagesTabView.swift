import Navigation
import SwiftUI

/// Bluesky direct messages as their own tab, backed by Quill's chat screens.
struct MessagesTabView: View {
    @Binding var isProfilePresented: Bool
    @Environment(SocialEnvironment.self) private var social

    var body: some View {
        let stack = social.messagesStack
        @Bindable var navigation = stack

        return NavigationStack(path: $navigation.path) {
            ChatView()
                .environment(\.routeNavigator, RouteNavigator(stack: stack, mode: .select))
                .navigationDestination(for: Route.self) { route in
                    RouteDestinationView(route: route)
                        .environment(\.routeNavigator, RouteNavigator(stack: stack, mode: .push))
                }
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Button {
                            isProfilePresented = true
                        } label: {
                            ViewerProfileAvatar(size: 30)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Profile")
                    }
                }
        }
    }
}
