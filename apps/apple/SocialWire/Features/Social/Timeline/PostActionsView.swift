import Feeds
import SwiftUI

struct PostActionsView: View {
    @State private var model: PostActionsModel
    @State private var viewerDID: String?
    @State private var accountCreatedAt: Date?
    @State private var confirmsDelete = false
    @State private var editsPost = false
    @State private var managementPending = false
    @State private var managementError: String?
    @State private var moderation = SocialModerationMenuModel()
    @Environment(SocialWireAppModel.self) private var appModel
    @Environment(AppServices.self) private var services
    @Environment(SocialEnvironment.self) private var social
    @Environment(DelegatedAccountsModel.self) private var delegatedAccounts

    init(post: TimelinePost) {
        model = PostActionsModel(post: post)
    }

    private var managedDelegatedAccount: DelegatedAccount? {
        guard DelegatedAccountsModel.isEnabled else { return nil }
        return delegatedAccounts.accounts.first { $0.did == model.post.author.did }
    }

    private var canManagePost: Bool {
        viewerDID == model.post.author.did
            || appModel.viewerDID == model.post.author.did
            || managedDelegatedAccount != nil
    }

    private func resolveManagementServices() async throws -> AppServices {
        let authorDID = model.post.author.did
        if viewerDID == authorDID { return services }
        if appModel.viewerDID == authorDID { return social.services }
        guard let account = managedDelegatedAccount,
              appModel.viewerDID == delegatedAccounts.ownerDID,
              delegatedAccounts.isCurrent(account) else {
            throw DelegatedAccountError.accountChanged
        }
        await account.restoreSession()
        guard appModel.viewerDID == delegatedAccounts.ownerDID,
              delegatedAccounts.isCurrent(account) else {
            throw DelegatedAccountError.accountChanged
        }
        guard account.isSignedIn else {
            throw DelegatedAccountError.sessionUnavailable
        }
        return SocialServicesFactory.make(
            xrpc: account.xrpc,
            viewerDID: account.did,
            articleEmbed: { _ in nil },
            linkPreview: { _ in nil }
        )
    }

    var body: some View {
        HStack(spacing: 0) {
            Button {
                model.isReplyPresented = true
            } label: {
                actionLabel("Reply", systemImage: "bubble", count: model.post.replyCount)
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            Menu {
                Button {
                    Task { await model.toggleRepost(using: services.postActionSource) }
                } label: {
                    Label(
                        model.repostURI == nil ? "Repost" : "Undo Repost",
                        systemImage: "arrow.2.squarepath"
                    )
                }
                .disabled(model.isUpdatingRepost)

                Button {
                    model.isQuotePresented = true
                } label: {
                    Label("Quote Post", systemImage: "quote.bubble")
                }
            } label: {
                actionLabel(
                    "Reposts and Quotes",
                    systemImage: "arrow.2.squarepath",
                    count: model.repostAndQuoteCount,
                    activeColor: model.hasRepostedOrQuoted ? .green : nil
                )
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            Button {
                Task { await model.toggleLike(using: services.postActionSource) }
            } label: {
                actionLabel(
                    "Like",
                    systemImage: model.likeURI == nil ? "heart" : "heart.fill",
                    count: model.likeCount,
                    activeColor: model.likeURI == nil ? nil : .red
                )
            }
            .disabled(model.isUpdatingLike)
            .frame(maxWidth: .infinity, alignment: .leading)

            Menu {
                if canManagePost {
                    if PostManagementClient.canEdit(createdAt: model.post.createdAt, updatedAt: services.postManagement.edits[model.post.uri]?.updatedAt, accountCreatedAt: accountCreatedAt) {
                        Button("Edit Post", systemImage: "pencil") { editsPost = true }
                    }
                    Button("Delete Post", systemImage: "trash", role: .destructive) { confirmsDelete = true }
                        .disabled(managementPending)
                }
                Button {
                    Task { @MainActor in
                        await Task.yield()
                        model.isTranslationPresented = true
                    }
                } label: {
                    Label("Translate", systemImage: "translate")
                }

                if let url = model.shareURL {
                    ShareLink(item: url) {
                        Label("Share", systemImage: "square.and.arrow.up")
                    }
                }

                if let viewerDID {
                    Section {
                        SocialThreadMuteButton(rootURI: model.post.replyRootURI ?? model.post.uri, model: moderation)
                        if viewerDID != model.post.author.did {
                            SocialAccountModerationItems(
                                did: model.post.author.did,
                                handle: model.post.author.handle,
                                post: .post(uri: model.post.uri, cid: model.post.cid),
                                model: moderation
                            )
                        }
                    }
                }
            } label: {
                Label("More", systemImage: "ellipsis")
                    .labelStyle(.iconOnly)
            }
            .frame(width: 28, alignment: .trailing)
        }
        .task(id: "\(model.post.uri):\(delegatedAccounts.accounts.map(\.did).joined(separator: ","))") {
            viewerDID = try? await services.currentAccountDID()
            guard canManagePost else { return }
            accountCreatedAt = await services.postManagement.accountCreatedAt(did: model.post.author.did, request: services.appViewRequest)
        }
        .confirmationDialog("Delete Post?", isPresented: $confirmsDelete, titleVisibility: .visible) {
            Button("Delete Post", role: .destructive) {
                Task {
                    guard canManagePost, !managementPending else { return }
                    managementPending = true
                    defer { managementPending = false }
                    do {
                        let managementServices = try await resolveManagementServices()
                        try await PostManagementClient(
                            did: model.post.author.did,
                            query: managementServices.postPDSRequest,
                            procedure: managementServices.postPDSProcedure
                        ).delete(model.post)
                        services.postManagement.markDeleted(model.post.uri)
                        social.markPostDeleted(model.post.uri)
                        model.didPublishReply()
                    } catch { managementError = error.localizedDescription }
                }
            }
            Button("Cancel", role: .cancel) { }
        } message: { Text("This permanently deletes your post.") }
        .alert("Post Could Not Be Changed", isPresented: Binding(get: { managementError != nil }, set: { if !$0 { managementError = nil } })) {
            if let account = managedDelegatedAccount {
                Button("Reauthorize Account") {
                    Task { _ = await delegatedAccounts.reauthorize(account) }
                }
            } else {
                Button("Sign In Again") {
                    Task { _ = await appModel.reauthorizeSocialSession() }
                }
            }
            Button("OK", role: .cancel) { managementError = nil }
        } message: { Text(managementError ?? "") }
        .sheet(isPresented: $editsPost) {
            if canManagePost {
                PostEditView(
                    post: model.post,
                    viewerDID: model.post.author.did,
                    accountCreatedAt: accountCreatedAt,
                    delegatedAccount: managedDelegatedAccount
                )
            }
        }
        .socialModerationDialogs(moderation)
        .disabled(services.postManagement.deleted.contains(model.post.uri))
        .onChange(of: services.postManagement.edits[model.post.uri]?.updatedAt, initial: true) { _, value in
            if value != nil, let edit = services.postManagement.edits[model.post.uri] { model.didEditPost(edit) }
        }
        .buttonStyle(.borderless)
        .font(.subheadline)
        .foregroundStyle(.secondary)
        .sensoryFeedback(.success, trigger: model.feedbackGeneration)
        .sensoryFeedback(.error, trigger: model.errorGeneration)
        .sheet(isPresented: $model.isReplyPresented) {
            ReplyComposerView(model: model)
        }
        .sheet(isPresented: $model.isQuotePresented) {
            QuotePostComposerView(model: model)
        }
        .sheet(isPresented: $model.isTranslationPresented) {
            PostTranslationView(text: model.post.text)
        }
    }

    private func actionLabel(
        _ title: LocalizedStringResource,
        systemImage: String,
        count: Int,
        activeColor: Color? = nil
    ) -> some View {
        HStack(spacing: 4) {
            Image(systemName: systemImage)
                .frame(width: 18)

            Text("8.8M")
                .hidden()
                .overlay(alignment: .leading) {
                    Text(count, format: .number.notation(.compactName))
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                }
                .monospacedDigit()
        }
        .foregroundStyle(activeColor ?? .secondary)
        .contentTransition(.symbolEffect(.replace))
        .animation(.easeInOut(duration: 0.2), value: systemImage)
        .animation(.easeInOut(duration: 0.2), value: activeColor)
        .accessibilityLabel(Text(title))
        .accessibilityValue(Text(count, format: .number))
    }
}
