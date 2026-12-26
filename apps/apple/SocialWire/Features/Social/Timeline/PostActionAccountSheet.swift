import ATProtoCore
import Feeds
import SwiftUI

struct PostActionAccountSheet: View {
    let post: TimelinePost
    let action: SocialPostAccountAction
    var onPersonalUpdate: (TimelinePost) -> Void = { _ in }
    @Environment(SocialWireAppModel.self) private var appModel
    @Environment(AppServices.self) private var personalServices
    @Environment(DelegatedAccountsModel.self) private var accounts
    @Environment(\.dismiss) private var dismiss
    @State private var selectedDID: String?
    @State private var actorServices: AppServices?
    @State private var target: SocialPostActionTarget?
    @State private var freshPost: TimelinePost?
    @State private var loginIdentity: UUID?
    @State private var ownerIdentity: UUID?
    @State private var busy = false
    @State private var failure: String?
    @State private var showsComposer = false
    @State private var completed = 0

    private var selectedAccount: DelegatedAccount? {
        accounts.accounts.first { $0.did == selectedDID }
    }

    private var buttonTitle: LocalizedStringResource {
        guard target?.isActive(action) == true else { return action.title }
        switch action {
        case .like: return "Unlike"
        case .repost: return "Undo Repost"
        case .bookmark: return "Remove Bookmark"
        case .reply, .quote: return action.title
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                Picker("Account", selection: $selectedDID) {
                    Text("Personal Account").tag(String?.none)
                    ForEach(accounts.accounts) { account in
                        Text(account.profile?.title ?? account.did).tag(Optional(account.did))
                    }
                }
                .disabled(busy)
                Text(post.text).lineLimit(5)
                if let failure {
                    Text(failure).foregroundStyle(.red)
                    Button("Retry") { Task { await load() } }.disabled(busy)
                } else if target == nil {
                    ProgressView("Checking Account")
                }
                Button {
                    if action.isComposer { showsComposer = true }
                    else { Task { await perform() } }
                } label: {
                    Text(buttonTitle)
                }
                .disabled(target == nil || busy || failure != nil)
            }
            .navigationTitle(Text(action.title))
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }.disabled(busy)
                }
            }
            .interactiveDismissDisabled(busy)
            .task(id: selectedDID) { await load() }
            .sensoryFeedback(.success, trigger: completed)
            .sheet(isPresented: $showsComposer) {
                if let freshPost {
                    PostComposerView(context: action == .reply ? .reply(freshPost) : .quote(freshPost),
                                     postingAccountDID: selectedDID) {
                        showsComposer = false
                        dismiss()
                    }
                }
            }
        }
    }

    private func requireActor() throws {
        guard appModel.viewerDID == accounts.ownerDID,
              appModel.authService.loginIdentity == ownerIdentity else { throw DelegatedAccountError.accountChanged }
        if selectedDID != nil {
            guard let account = selectedAccount, accounts.isCurrent(account), account.isSignedIn,
                  account.auth.loginIdentity == loginIdentity else { throw DelegatedAccountError.accountChanged }
        }
    }

    private func load() async {
        let requestedDID = selectedDID
        target = nil
        freshPost = nil
        actorServices = nil
        failure = nil
        ownerIdentity = appModel.authService.loginIdentity
        do {
            let services: AppServices
            if let selectedDID {
                guard let account = selectedAccount, accounts.isCurrent(account) else { throw DelegatedAccountError.accountChanged }
                await account.restoreSession()
                guard !Task.isCancelled, requestedDID == self.selectedDID else { return }
                guard account.isSignedIn else { throw DelegatedAccountError.sessionUnavailable }
                loginIdentity = account.auth.loginIdentity
                services = SocialServicesFactory.make(xrpc: account.xrpc, viewerDID: selectedDID,
                    appViewService: appModel.socialProxy, articleEmbed: { _ in nil }, linkPreview: { _ in nil })
            } else {
                services = personalServices
                loginIdentity = nil
            }
            try requireActor()
            await services.moderation.load(services: services)
            try requireActor()
            let data = try await services.appViewRequest("app.bsky.feed.getPostThread",
                ["uri": post.uri, "depth": "0", "parentHeight": "0"])
            try requireActor()
            try Task.checkCancellation()
            guard requestedDID == selectedDID else { return }
            let target = try SocialPostActionTarget(data: data, uri: post.uri, cid: post.cid)
            let thread = try await ATProtoPostThreadSource(request: { _ in data }).thread(uri: ATProtoCore.ATURI(post.uri))
            guard let fresh = thread.entries.first(where: \.isFocused)?.post,
                  let snapshot = services.moderation.snapshot else {
                throw SocialWireError.badResponse(String(localized: "Moderation settings are unavailable for this account."))
            }
            let labels = (fresh.labels + fresh.author.labels).map {
                SocialModerationSnapshot.Label(source: $0.source, value: $0.value, negated: $0.isNegation)
            }
            guard snapshot.decision(labels: labels, authorDID: fresh.author.did) == .show else {
                throw SocialWireError.badResponse(String(localized: "This post is unavailable for this account."))
            }
            try Task.checkCancellation()
            guard requestedDID == selectedDID else { return }
            self.target = target
            freshPost = fresh
            actorServices = services
        } catch {
            guard !Task.isCancelled, requestedDID == selectedDID else { return }
            failure = error.localizedDescription
        }
    }

    private func perform() async {
        guard !busy, let target, let freshPost, let services = actorServices else { return }
        busy = true
        failure = nil
        defer { busy = false }
        do {
            try requireActor()
            let source = services.postActionSource
            switch action {
            case .like:
                if let uri = target.likeURI { try await source.unlike(recordURI: uri) }
                else { _ = try await source.like(freshPost) }
            case .repost:
                if let uri = target.repostURI { try await source.undoRepost(recordURI: uri) }
                else { _ = try await source.repost(freshPost) }
            case .bookmark:
                var body: [String: JSONValue] = ["uri": .string(post.uri)]
                if !target.bookmarked { body["cid"] = .string(post.cid) }
                _ = try await services.appViewProcedure(target.bookmarked
                    ? "app.bsky.bookmark.deleteBookmark" : "app.bsky.bookmark.createBookmark",
                    JSONEncoder().encode(body))
            case .reply, .quote:
                return
            }
            try requireActor()
            completed += 1
            await load()
            if selectedDID == nil, let refreshed = self.freshPost { onPersonalUpdate(refreshed) }
        } catch {
            failure = error.localizedDescription
        }
    }
}
