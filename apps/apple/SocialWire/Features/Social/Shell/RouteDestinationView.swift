import Navigation
import SwiftUI
import Feeds

/// Maps a route to its screen. Feature screens replace this unavailable state as they are built.
struct RouteDestinationView: View {
    @Environment(\.socialTerms) private var terms
    let route: Route

    @Environment(\.supportsMultipleWindows) private var supportsMultipleWindows
    @Environment(\.openWindow) private var openWindow
    @Environment(AppServices.self) private var services
    @State private var feedName: String?

    @ViewBuilder
    var body: some View {
        switch route {
        case let .thread(uri):
            PostThreadView(uri: uri, source: services.postThreadSource)
                .roundedNavigationTitle(route.title(terms: terms))
                .toolbar { routeToolbar }
        case let .feed(uri):
            FeedRouteView(
                timeline: TimelineModel(
                    source: services.feedTimelineSource(PinnedFeed(uri: uri, name: "Feed"))
                )
            )
            .roundedNavigationTitle(feedName.map { "\($0)" } ?? route.title(terms: terms))
            .toolbar { routeToolbar }
            .task(id: uri) {
                feedName = nil
                feedName = try? await PinnedFeed.generator(uri, request: services.appViewRequest).name
            }
        case let .list(uri):
            FeedRouteView(
                timeline: TimelineModel(source: ATProtoTimelineSource { parameters in
                    var listParameters = parameters
                    listParameters["list"] = uri.description
                    return try await services.appViewRequest("app.bsky.feed.getListFeed", listParameters)
                })
            )
            .roundedNavigationTitle("List")
            .toolbar { routeToolbar }
        case let .conversation(id):
            ConversationView(conversationID: id)
        case let .profile(actor):
            SocialProfileView(actor: actor.description)
        case let .hashtag(topic):
            if let euroskyTopic = EuroskyTopicTag.topicFromRoutePayload(topic) {
                EuroskyTopicRouteView(topic: euroskyTopic)
                    .toolbar { routeToolbar }
            } else {
                FeedRouteView(
                    timeline: trendingTimeline(topic: topic),
                    stockTicker: CashtagTickerDetector.tickerTopic(in: topic)
                )
                .roundedNavigationTitle(topicTitle(topic))
                .toolbar { routeToolbar }
            }
        default:
            ContentUnavailableView(
                route.title(terms: terms),
                systemImage: "hammer",
                description: Text("This screen is under construction.")
            )
            .roundedNavigationTitle(route.title(terms: terms))
            .toolbar { routeToolbar }
        }
    }

    private func trendingTimeline(topic: String) -> TimelineModel {
        TimelineModel(source: ATProtoTimelineSource { parameters in
            var searchParameters = parameters
            searchParameters["q"] = topic
            searchParameters["sort"] = "top"
            let data = try await services.appViewRequest(
                "app.bsky.feed.searchPosts",
                searchParameters
            )
            guard var object = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let posts = object.removeValue(forKey: "posts") as? [[String: Any]] else {
                throw URLError(.cannotParseResponse)
            }
            object["feed"] = posts.map { ["post": $0] }
            return try JSONSerialization.data(withJSONObject: object)
        })
    }

    private func topicTitle(_ topic: String) -> LocalizedStringResource {
        topic.hasPrefix("$") ? "\(topic)" : "#\(topic)"
    }

    @ToolbarContentBuilder
    private var routeToolbar: some ToolbarContent {
        if supportsMultipleWindows {
            ToolbarItem(placement: .secondaryAction) {
                Button("Open in New Window", systemImage: "macwindow.badge.plus") {
                    openWindow(id: DetachedRouteView.windowID, value: route)
                }
            }
        }
    }
}
