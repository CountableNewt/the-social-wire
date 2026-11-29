import Feeds
import SwiftUI

/// The viewer's saved Bluesky posts, reached from the Social top bar.
struct BookmarksView: View {
    @Environment(AppServices.self) private var services

    var body: some View {
        FeedRouteView(timeline: TimelineModel(source: BookmarksTimelineSource.make(request: services.appViewRequest)))
            .roundedNavigationTitle("Bookmarks", inlineTitleFont: .body.weight(.semibold))
    }
}
