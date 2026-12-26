import ATProtoCore
import Feeds
import SwiftUI

private struct NotificationAccountAction: Identifiable {
    let id = UUID()
    let post: TimelinePost
    let action: SocialPostAccountAction
}

struct NotificationsView: View {
    @Environment(\.socialTerms) private var terms
    @Environment(AppServices.self) private var services
    @Environment(SocialEnvironment.self) private var social
    @Environment(\.routeNavigator) private var navigator
    @State private var actorGroup: NotificationsModel.NotificationGroup?
    @State private var accountAction: NotificationAccountAction?

    private var model: NotificationsModel { social.notifications }

    var body: some View {
        @Bindable var model = social.notifications

        VStack(spacing: 0) {
            Picker("Notification Filter", selection: $model.filter) {
                ForEach(NotificationsModel.Filter.allCases) { filter in
                    Text(filter.rawValue).tag(filter)
                }
            }
            .pickerStyle(.segmented)
            .padding(.horizontal)
            .padding(.vertical, 6)

            Divider()

            notificationList
        }
        .roundedNavigationTitle("Notifications", inlineTitleFont: .body.weight(.semibold))
        .toolbar {
            ToolbarItem(placement: .socialTrailing) {
                Button("Mark All As Read", systemImage: "checkmark.circle") {
                    Task {
                        if await model.markAllRead(using: services.appViewProcedure) {
                            services.notificationBadge.clear()
                        }
                    }
                }
                .disabled(!model.notifications.contains { !$0.isRead })
            }
        }
        .sensoryFeedback(.selection, trigger: model.filter)
        .sensoryFeedback(.success, trigger: model.markReadSuccessCount)
        .alert("Couldn’t Mark Notifications As Read", isPresented: readErrorBinding) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(model.readErrorMessage ?? "Please try again.")
        }
        .sheet(item: $actorGroup) { group in
            NotificationActorsView(authors: group.authors) { author in
                actorGroup = nil
                guard let actor = try? ActorIdentifier(author.did) else { return }
                navigator?(.profile(actor))
            }
        }
        .sheet(item: $accountAction) { target in
            PostActionAccountSheet(post: target.post, action: target.action)
        }
        .sensoryFeedback(.selection, trigger: actorGroup?.id)
        .task {
            // Rows prefetched in the background paint immediately; only an empty list shows a spinner.
            if model.notifications.isEmpty {
                await model.load(using: services.appViewRequest)
            } else {
                await model.refreshLatest(using: services.appViewRequest)
            }
        }
    }

    @ViewBuilder
    private var notificationList: some View {
        if model.notifications.isEmpty, model.isLoading {
            ProgressView("Loading Notifications")
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if model.notifications.isEmpty, model.didFail {
            ContentUnavailableView {
                Label("Notifications Unavailable", systemImage: "wifi.exclamationmark")
            } description: {
                Text("The Social Wire couldn’t load your notifications.")
            } actions: {
                Button("Try Again") {
                    Task { await refreshNotifications() }
                }
                .buttonStyle(.borderedProminent)
            }
        } else if model.visibleNotifications.isEmpty {
            ContentUnavailableView(
                model.filter == .mentions ? "No Mentions" : "No Notifications",
                systemImage: model.filter == .mentions ? "at" : "bell",
                description: Text(
                    model.filter == .mentions
                        ? "\(terms.posts) that mention you will appear here."
                        : "New activity will appear here."
                )
            )
        } else {
            List(model.visibleGroups) { group in
                NotificationGroupRow(
                    group: group,
                    postPreview: postPreview(for: group.latest),
                    onOpen: { openAndMarkRead(group.latest) },
                    onShowActors: { actorGroup = group }
                )
                .contextMenu {
                    if let actionPost = model.actionPost(for: group.latest) {
                        Menu("Act As Account", systemImage: "person.2") {
                            Button("Like", systemImage: "heart") {
                                accountAction = NotificationAccountAction(post: actionPost, action: .like)
                            }
                            Button("Repost", systemImage: "arrow.2.squarepath") {
                                accountAction = NotificationAccountAction(post: actionPost, action: .repost)
                            }
                            Button("Reply", systemImage: "bubble") {
                                accountAction = NotificationAccountAction(post: actionPost, action: .reply)
                            }
                            Button("Quote \(terms.post.rawValue)", systemImage: "quote.bubble") {
                                accountAction = NotificationAccountAction(post: actionPost, action: .quote)
                            }
                            Button("Bookmark", systemImage: "bookmark") {
                                accountAction = NotificationAccountAction(post: actionPost, action: .bookmark)
                            }
                        }
                    }
                }
                .listRowBackground(group.isRead ? Color.clear : Color.accentColor.opacity(0.06))
                .task {
                    async let pagination: Void = model.loadMore(
                        after: group,
                        using: services.appViewRequest
                    )
                    async let preview: Void = model.loadPostPreview(
                        for: group.latest,
                        using: services.appViewRequest
                    )
                    _ = await (pagination, preview)
                }
            }
            .listStyle(.plain)
            .refreshable {
                await refreshNotifications()
            }
            .overlay(alignment: .bottom) {
                if model.isLoadingMore {
                    ProgressView()
                        .padding()
                }
            }
        }
    }

    private func postPreview(
        for notification: NotificationsModel.NotificationItem
    ) -> NotificationsModel.PostPreview? {
        guard let uri = model.postURI(for: notification) else { return nil }
        return model.postPreviews[uri]
    }

    private func refreshNotifications() async {
        if await model.refreshAndMarkPreviouslyLoadedRead(
            using: services.appViewRequest,
            procedure: services.appViewProcedure
        ) {
            await services.notificationBadge.refresh()
        }
    }

    private var readErrorBinding: Binding<Bool> {
        Binding(
            get: { model.readErrorMessage != nil },
            set: { if !$0 { model.dismissReadError() } }
        )
    }

    private func openAndMarkRead(_ notification: NotificationsModel.NotificationItem) {
        Task {
            if await model.markRead(through: notification.indexedAt, using: services.appViewProcedure) {
                await services.notificationBadge.refresh()
            }
        }
        open(notification)
    }

    private func open(_ notification: NotificationsModel.NotificationItem) {
        if notification.reason == "follow" || notification.reason == "contact-match" {
            guard let actor = try? ActorIdentifier(notification.author.did) else { return }
            navigator?(.profile(actor))
            return
        }

        let directPostReasons = ["mention", "reply", "quote", "subscribed-post"]
        let target = directPostReasons.contains(notification.reason)
            ? notification.uri
            : notification.reasonSubject
        guard let target, let uri = try? ATProtoCore.ATURI(target) else { return }
        navigator?(.thread(uri))
    }
}
