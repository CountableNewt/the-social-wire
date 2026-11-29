import Navigation
import SwiftUI

/// The avatar destination shares the signed-in viewer's services and supports profile links.
struct CurrentProfileView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var stack = RouteStack()

    var body: some View {
        @Bindable var navigation = stack
        NavigationStack(path: $navigation.path) {
            SocialProfileView(actor: nil, isAccountRoot: true)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Done") { dismiss() }
                    }
                }
                .navigationDestination(for: Route.self) { route in
                    RouteDestinationView(route: route)
                }
        }
        .environment(\.routeNavigator, RouteNavigator(stack: stack, mode: .push))
    }
}
