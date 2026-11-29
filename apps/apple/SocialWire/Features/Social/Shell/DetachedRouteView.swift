import Navigation
import SwiftUI

/// A route opened in its own window. Gated on the session like every other window, so a window
/// restored after signing out doesn't keep showing someone's content.
struct DetachedRouteView: View {
    static let windowID = "route"

    let route: Route

    @Environment(SocialWireAppModel.self) private var appModel

    var body: some View {
        Group {
            if appModel.viewerDID != nil {
                DetachedRouteStackView(route: route)
            } else {
                SignInRequiredView()
            }
        }
        .readsLayoutTier()
        .readsReservedRegions()
    }
}
