import Navigation
import SwiftUI

/// A detached window's navigation: the route it was opened with, plus anything pushed on top.
struct DetachedRouteStackView: View {
    let route: Route

    @State private var stack = RouteStack()

    var body: some View {
        @Bindable var navigation = stack

        return NavigationStack(path: $navigation.path) {
            RouteDestinationView(route: route)
                .navigationDestination(for: Route.self) { pushed in
                    RouteDestinationView(route: pushed)
                }
        }
        .environment(\.routeNavigator, RouteNavigator(stack: stack, mode: .push))
    }
}
