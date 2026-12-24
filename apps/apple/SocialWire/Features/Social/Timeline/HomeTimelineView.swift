import Feeds
import SwiftUI

struct HomeTimelineView: View {
    @Environment(\.scenePhase) private var scenePhase
    @Environment(SocialEnvironment.self) private var social
    @State private var selectedFeedID = HomeFeedItem.home.id
    @State private var rejectsFeedTaps = false
    @State private var tapRejectionTask: Task<Void, Never>?
    @State private var showsComposer = false

    private var activeDelegatedContext: DelegatedHomeFeedContext? {
        social.activeHomeDelegatedAccount.map { social.delegatedHomeContext(for: $0) }
    }

    private var activeAccountID: String {
        activeDelegatedContext?.account.did ?? social.viewerDID
    }

    private var activeFeeds: HomeFeedsModel {
        activeDelegatedContext?.feeds ?? social.feeds
    }

    private var activePinnedFeeds: PinnedFeedsModel {
        activeDelegatedContext?.pinnedFeeds ?? social.pinnedFeeds
    }

    private var activeServices: AppServices {
        activeDelegatedContext?.services ?? social.services
    }

    private var items: [HomeFeedItem] {
        [.home] + activePinnedFeeds.feeds.map(HomeFeedItem.init(feed:))
    }

    private var selectedIndex: Int {
        items.firstIndex { $0.id == selectedFeedID } ?? 0
    }

    private var selectedItem: HomeFeedItem {
        items[selectedIndex]
    }

    var body: some View {
        chromeContent
            .onChange(of: selectedFeedID) { _, _ in prefetchAdjacentFeeds() }
            .onChange(of: activeAccountID) { _, _ in
                selectedFeedID = HomeFeedItem.home.id
                prefetchAdjacentFeeds()
            }
            .onChange(of: social.delegatedAccounts.accounts.map(\.record)) { _, _ in
                social.reconcileDelegatedHomeAccounts()
            }
            .onChange(of: scenePhase) { _, phase in
                handleScenePhaseChange(phase)
            }
            .onChange(of: items) { _, updatedItems in
                handleItemsChange(updatedItems)
            }
            .task(id: activeAccountID) {
                await loadActiveAccount()
            }
            .onDisappear {
                tapRejectionTask?.cancel()
                rejectsFeedTaps = false
            }
            .sheet(isPresented: $showsComposer) {
                PostComposerView(postingAccountDID: activeDelegatedContext?.account.did) {
                    let feeds = activeFeeds
                    let item = selectedItem
                    Task { await feeds.timeline(for: item).refresh() }
                }
            }
    }

    private var chromeContent: some View {
        timelineContent
            .navigationTitle("Home")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if social.canShowHomeAccountSwitcher {
                    ToolbarItem(placement: .principal) {
                        HomeAccountSwitcherMenu(social: social)
                    }
                }
            }
            // The toolbar holds the avatar and section buttons, so the feed picker gets its own
            // full-width bar under it, sharing the navigation bar's scroll-edge treatment.
            .safeAreaBar(edge: .top) {
                HomeFeedPicker(items: items, selection: $selectedFeedID)
                    .padding(.horizontal)
                    .padding(.vertical, 4)
            }
            .sensoryFeedback(.selection, trigger: selectedFeedID)
            .sensoryFeedback(.selection, trigger: activeAccountID)
    }

    private func handleScenePhaseChange(_ phase: ScenePhase) {
        guard phase == .active else { return }
        let pinnedFeeds = activePinnedFeeds
        Task { await pinnedFeeds.load() }
    }

    private func handleItemsChange(_ updatedItems: [HomeFeedItem]) {
        if !updatedItems.contains(where: { $0.id == selectedFeedID }) {
            selectedFeedID = HomeFeedItem.home.id
        }
        prefetchAdjacentFeeds()
    }

    private func loadActiveAccount() async {
        if let context = activeDelegatedContext {
            await context.services.moderation.load(services: context.services)
            await context.pinnedFeeds.load()
        }
        prefetchAdjacentFeeds()
    }

    private var timelineContent: some View {
        TimelineFeedView(
            feed: activeFeeds.feedTimeline(for: selectedItem),
            mixSavedFeeds: selectedItem.feed == nil && social.savedFeedPosts,
            pinnedFeeds: activePinnedFeeds
        )
        .environment(activeServices)
        .id("\(activeAccountID):\(selectedFeedID)")
        .overlay(alignment: .bottomTrailing) {
            composeButton
        }
        .overlay {
            // Intercept new taps without setting isEnabled, which dims every
            // control (and the chart) while a horizontal swipe is in flight.
            if rejectsFeedTaps {
                Color.clear
                    .contentShape(.rect)
                    .onTapGesture {}
                    .accessibilityHidden(true)
            }
        }
        .simultaneousGesture(
            DragGesture(minimumDistance: 10)
                .onChanged { value in
                    guard FeedSwipeGestureEvaluator.isHorizontalIntent(
                        translation: value.translation
                    ) else { return }

                    tapRejectionTask?.cancel()
                    rejectsFeedTaps = true
                }
                .onEnded { value in
                    if let destination = FeedSwipeGestureEvaluator.destinationIndex(
                        currentIndex: selectedIndex,
                        feedCount: items.count,
                        translation: value.translation,
                        predictedEndTranslation: value.predictedEndTranslation
                    ) {
                        select(items[destination])
                    }

                    releaseFeedTapsAfterGesture()
                }
        )
    }

    private var composeButton: some View {
        Button {
            showsComposer = true
        } label: {
            Image(systemName: "square.and.pencil")
                .font(.system(size: 23, weight: .semibold))
                .frame(width: 56, height: 56, alignment: .center)
        }
        .foregroundStyle(.white)
        .buttonStyle(.glass(.regular.tint(.accentColor.opacity(0.65))))
        .buttonBorderShape(.circle)
        .tint(.accentColor)
        .padding(20)
        .sensoryFeedback(.selection, trigger: showsComposer)
        .accessibilityLabel("New Post")
    }

    private func releaseFeedTapsAfterGesture() {
        tapRejectionTask?.cancel()
        tapRejectionTask = Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(150))
            guard !Task.isCancelled else { return }
            rejectsFeedTaps = false
        }
    }

    private func select(_ item: HomeFeedItem) {
        selectedFeedID = item.id
    }

    private func prefetchAdjacentFeeds() {
        let neighbors = [selectedIndex - 1, selectedIndex + 1]
            .filter { items.indices.contains($0) }
            .map { items[$0] }

        for item in neighbors {
            let timeline = activeFeeds.timeline(for: item)
            Task { await timeline.load() }
        }
    }
}
