import Feeds
import Observation

@MainActor
@Observable
final class HomeFeedsModel {
    typealias SourceFactory = @MainActor (PinnedFeed) -> any TimelineSource

    private let homeTimeline: FeedTimeline
    private let sourceFactory: SourceFactory
    private let maximumCachedTimelines: Int
    // These are lookup bookkeeping, not view state. SwiftUI reads timeline(for:)
    // during body evaluation, so observing its LRU writes would invalidate that
    // same body on every cached lookup. Each TimelineModel observes its own state.
    @ObservationIgnored private var timelines: [String: FeedTimeline] = [:]
    @ObservationIgnored private var accessOrder: [String] = []

    init(
        homeSource: any TimelineSource,
        maximumCachedTimelines: Int = 5,
        sourceFactory: @escaping SourceFactory
    ) {
        self.homeTimeline = FeedTimeline(source: homeSource)
        self.maximumCachedTimelines = max(maximumCachedTimelines, 1)
        self.sourceFactory = sourceFactory
    }

    func timeline(for item: HomeFeedItem) -> TimelineModel {
        feedTimeline(for: item).model
    }

    struct FeedTimeline {
        let model: TimelineModel
        let source: HomeTimelineSource

        @MainActor init(source: any TimelineSource) {
            self.source = HomeTimelineSource(base: source)
            model = TimelineModel(source: self.source)
        }
    }

    func feedTimeline(for item: HomeFeedItem) -> FeedTimeline {
        guard let feed = item.feed else { return homeTimeline }
        if let timeline = timelines[item.id] {
            recordAccess(to: item.id)
            return timeline
        }

        let timeline = FeedTimeline(source: sourceFactory(feed))
        timelines[item.id] = timeline
        recordAccess(to: item.id)
        evictInactiveTimelinesIfNeeded()
        return timeline
    }

    private func recordAccess(to id: String) {
        accessOrder.removeAll { $0 == id }
        accessOrder.append(id)
    }

    private func evictInactiveTimelinesIfNeeded() {
        while timelines.count > maximumCachedTimelines, let leastRecentlyUsedID = accessOrder.first {
            accessOrder.removeFirst()
            timelines[leastRecentlyUsedID] = nil
        }
    }
}
