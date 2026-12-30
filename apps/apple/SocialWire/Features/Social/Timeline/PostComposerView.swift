import Feeds
import PhotosUI
import SwiftData
import SwiftUI
import UniformTypeIdentifiers

struct PostComposerView: View {
    @Environment(\.socialTerms) private var terms
    @Environment(AppServices.self) private var services
    @Environment(DelegatedAccountsModel.self) private var delegatedAccounts
    @Environment(LivePostModel.self) private var livePosts
    @Environment(\.dismiss) private var dismiss
    @Query private var settings: [AppSettings]
    @State private var model: PostComposerModel
    @State private var photoItems: [PhotosPickerItem] = []
    @State private var showsFileImporter = false
    @State private var showsGIFPicker = false
    @State private var attachmentForAltText: PostComposerModel.Attachment?
    @State private var isGeneratingAltTextForAll = false
    @State private var imagePreparationCompleted = 0
    @State private var imagePreparationTotal = 0
    @FocusState private var focusedDraftID: UUID?
    private let onPosted: () -> Void

    init(
        context: PostComposerModel.Context = .post,
        postingAccountDID: String? = nil,
        initialTopic: String? = nil,
        startedFromFeedURI: String? = nil,
        onPosted: @escaping () -> Void = {}
    ) {
        _model = State(initialValue: PostComposerModel(
            context: context,
            postingAccountDID: postingAccountDID,
            initialTopic: initialTopic,
            startedFromFeedURI: startedFromFeedURI
        ))
        self.onPosted = onPosted
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                ScrollViewReader { proxy in
                    ScrollView {
                        VStack(spacing: 16) {
                            if let post = model.context.referencedPost {
                                ComposerReferencedPostView(
                                    title: contextTitle,
                                    post: post
                                )
                            }

                            ForEach(Array(model.drafts.enumerated()), id: \.element.id) { index, draft in
                                draftComposer(draft) { target in
                                    Task { @MainActor in
                                        await Task.yield()
                                        proxy.scrollTo(target, anchor: .bottom)
                                    }
                                }
                                    .disabled(model.isSending || index < model.publishedCount)
                                    .id(draft.id)
                            }
                        }
                        .padding()
                    }
                    .safeAreaPadding(.bottom, focusedDraftID == nil ? 0 : 76)
                    .onChange(of: focusedDraftID) { _, id in
                        if let id {
                            model.activate(id)
                            proxy.scrollTo(id, anchor: .top)
                        }
                    }
                    .onChange(of: model.drafts.count) { _, _ in
                        proxy.scrollTo(model.activeDraftID, anchor: .top)
                    }
                }

                if focusedDraftID == nil {
                    attachmentBar
                        .disabled(model.isSending)
                        .padding()
                }
            }
            .roundedNavigationTitle(navigationTitle)
            .platformInlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if let event = liveEvent {
                        Button(livePosts.isWorking ? "Publishing…" : "Post Update") {
                            Task {
                                if await livePosts.publish(model.drafts.first?.text ?? "", media: liveMedia) {
                                    onPosted()
                                    dismiss()
                                }
                            }
                        }
                        .disabled(!canPublishLiveUpdate || livePosts.isWorking)
                        .accessibilityHint("Adds an update to \(event.title)")
                    } else {
                        Button("Post") {
                            Task {
                                await model.send(
                                    using: postingSource,
                                    requiringAltText: requiresAltText,
                                    quotedPostResolver: services.resolveQuotedPost
                                )
                            }
                        }
                        .disabled(!model.canPost(requiringAltText: requiresAltText) || model.isSending)
                    }
                }
            }
        }
#if os(macOS)
        .frame(minWidth: 500, idealWidth: 620, minHeight: 350, idealHeight: 480)
#endif
        .overlayPreferenceValue(ComposerAccessoryPreferenceKey.self, alignment: .bottom) { accessory in
            if let accessory {
                accessory
                    .padding(.horizontal, 16)
                    .padding(.bottom, 10)
            }
        }
        .sheet(item: $attachmentForAltText) { attachment in
            ComposerAltTextView(
                attachment: attachment,
                allowsGeneration: allowsComposerAltTextGeneration
            ) { altText in
                model.updateAltText(altText, for: attachment.id)
            }
        }
        .task {
            await Task.yield()
            focusedDraftID = model.drafts.first?.id
            await model.resolveFeedTopic()
        }
        .onChange(of: photoItems) { _, items in
            Task { await importPhotos(items) }
        }
        .onChange(of: model.didPost) { _, didPost in
            if didPost {
                onPosted()
                dismiss()
            }
        }
        .fileImporter(
            isPresented: $showsFileImporter,
            allowedContentTypes: [.image],
            allowsMultipleSelection: true
        ) { result in
            Task { await importFiles(result) }
        }
        .sheet(isPresented: $showsGIFPicker) {
            KlipyGIFPicker { gif in
                showsGIFPicker = false
                Task { await importGIF(gif) }
            }
        }
        .alert(composerErrorTitle, isPresented: errorBinding) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(model.errorMessage ?? "")
        }
        .interactiveDismissDisabled(model.isSending || livePosts.isWorking)
        .alert("Live \(terms.post.rawValue) Failed", isPresented: Binding(
            get: { livePosts.errorMessage != nil && liveEvent != nil },
            set: { if !$0 { livePosts.errorMessage = nil } }
        )) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(livePosts.errorMessage ?? "")
        }
        .sensoryFeedback(.success, trigger: livePosts.publishedUpdates)
    }

    private var navigationTitle: LocalizedStringResource {
        switch model.context {
        case .post: "New \(terms.post.rawValue)"
        case .reply: "Reply"
        case .quote: "Quote \(terms.post.rawValue)"
        }
    }

    private var contextTitle: LocalizedStringResource {
        switch model.context {
        case .post: "\(terms.post.rawValue)"
        case .reply: "Replying To"
        case .quote: "Quoting"
        }
    }

    private var firstPrompt: LocalizedStringKey {
        switch model.context {
        case .post: "What’s happening?"
        case .reply: "Write a reply"
        case .quote: "Add a comment"
        }
    }

    /// A live update applies only to a new personal post; replies, quotes, and delegated
    /// accounts always publish normally.
    private var allowsLiveEvent: Bool {
        guard case .post = model.context else { return false }
        return LivePostModel.isEnabled && model.drafts.count == 1 && model.drafts.first?.postingAccountDID == nil
    }

    private var liveEvent: LiveEvent? {
        allowsLiveEvent ? livePosts.selectedEvent : nil
    }

    /// The first draft's attachments as a live update: up to four images, or one GIF.
    private var liveMedia: LiveUpdateMedia {
        var media = LiveUpdateMedia()
        for attachment in model.drafts.first?.attachments ?? [] {
            if let url = attachment.sourceURL {
                media.gif = (url, attachment.altText)
            } else {
                media.images.append(.init(data: attachment.data, mimeType: attachment.mimeType, alt: attachment.altText,
                                          width: attachment.width, height: attachment.height))
            }
        }
        return media
    }

    /// A live update is one post; threads publish through the normal composer.
    private var canPublishLiveUpdate: Bool {
        guard model.drafts.count == 1, let draft = model.drafts.first else { return false }
        let hasText = !draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return (hasText || !draft.attachments.isEmpty) && (try? liveMedia.validate()) != nil
    }

    /// Delegated accounts publish through their own session; the personal account is the default.
    private func postingSource(for did: String?) throws -> MarkdownPostActionSource {
        guard let did else { return services.postActionSource }
        guard let account = delegatedAccounts.accounts.first(where: { $0.did == did }),
              account.isSignedIn, delegatedAccounts.isCurrent(account) else {
            throw DelegatedAccountError.sessionUnavailable
        }
        return account.postActionSource
    }

    private var attachmentBar: some View {
        HStack(spacing: 18) {
            if allowsLiveEvent {
                ComposerLivePostMenu()
            }
            PhotosPicker(
                selection: $photoItems,
                maxSelectionCount: max(
                    0,
                    PostComposerModel.maximumImageCount - model.activeAttachmentCount
                ),
                matching: .images
            ) {
                Label("Photos", systemImage: "photo.on.rectangle")
            }
            Button("Files", systemImage: "folder") {
                showsFileImporter = true
            }
            Button {
                showsGIFPicker = true
            } label: {
                Text("GIF")
                    .font(.caption.weight(.bold))
                    .padding(.horizontal, 5)
                    .padding(.vertical, 4)
                    .overlay {
                        RoundedRectangle(cornerRadius: 5)
                            .strokeBorder(lineWidth: 1.5)
                    }
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(.rect)
            }
            .accessibilityLabel("Choose GIF")
            Button("Add \(terms.post.rawValue)", systemImage: "plus.circle") {
                model.addDraft()
                focusedDraftID = model.activeDraftID
            }
            if model.isSending {
                ProgressView()
                Text("Publishing")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            } else if imagePreparationTotal > 0 {
                ProgressView(
                    value: Double(imagePreparationCompleted),
                    total: Double(imagePreparationTotal)
                )
                .frame(width: 44)
                Text("\(imagePreparationCompleted) of \(imagePreparationTotal)")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            ComposerCharacterCountView(
                count: model.text(for: model.activeDraftID).count,
                limit: PostComposerModel.maximumCharacterCount
            )
            .accessibilityIdentifier("composer-character-count")
        }
        .labelStyle(.iconOnly)
        .font(.title3)
        .foregroundStyle(.tint)
        .sensoryFeedback(.selection, trigger: showsFileImporter)
        .sensoryFeedback(.selection, trigger: showsGIFPicker)
        .sensoryFeedback(.selection, trigger: model.drafts.count)
    }

    @ViewBuilder
    private func draftComposer(
        _ draft: PostComposerModel.Draft,
        reveal: @escaping (String) -> Void
    ) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            ComposerAccountMenu(selectedDID: Binding(
                get: { draft.postingAccountDID },
                set: { model.setPostingAccount($0, for: draft.id) }
            ))
            if draft.id == model.drafts.first?.id, model.allowsTopic, liveEvent == nil {
                ComposerTopicFieldView(
                    topic: model.topicDraft,
                    onChange: { model.setTopic($0) },
                    onKnownSpelling: { model.applyKnownTopicSpelling($0) },
                    onDone: { focusedDraftID = draft.id }
                )
            }
            MentionComposerField(
                prompt: draft.id == model.drafts.first?.id ? firstPrompt : "Add another \(terms.post.rawValue.lowercased())",
                text: Binding(
                    get: { model.text(for: draft.id) },
                    set: { model.updateText($0, for: draft.id) }
                ),
                resolvedMentions: model.mentions(for: draft.id),
                focus: $focusedDraftID,
                draftID: draft.id,
                accentColor: selectedThemeColor,
                accessory: AnyView(attachmentBar.disabled(model.isSending)),
                showSuggestions: { reveal("suggestions-\(draft.id)") }
            ) { handle, did in
                model.setMention(handle: handle, did: did, for: draft.id)
            }
            .id("suggestions-\(draft.id)")
            .simultaneousGesture(
                TapGesture().onEnded { model.activate(draft.id) }
            )
            .task(id: draft.text) {
                await model.resolveLinkPreview(
                    for: draft.id,
                    using: services.resolveLinkPreview,
                    quotedPostResolver: services.resolveQuotedPost
                )
            }

            if let quotedPost = model.quotedPost(for: draft.id) {
                ComposerReferencedPostView(title: "Quoting", post: quotedPost)
                    .id("quote-\(draft.id)")
                    .onAppear {
                        if focusedDraftID == draft.id { reveal("quote-\(draft.id)") }
                    }
                Button("Remove Quote", systemImage: "xmark.circle") {
                    model.removeQuotedPost(for: draft.id)
                }
                .font(.subheadline)
                .buttonStyle(.borderless)
            }

            if let linkPreview = model.linkPreview(for: draft.id) {
                ExternalEmbedView(embed: linkPreview)
                    .id("preview-\(draft.id)")
                    .onAppear {
                        if focusedDraftID == draft.id { reveal("preview-\(draft.id)") }
                    }
                Button("Remove Link Preview", systemImage: "xmark.circle") {
                    model.removeLinkPreview(for: draft.id)
                }
                .font(.subheadline)
                .buttonStyle(.borderless)
            }

            if !draft.attachments.isEmpty {
                PostComposerAttachmentsView(
                    attachments: draft.attachments,
                    onRemove: model.remove,
                    onEditAltText: { attachmentForAltText = $0 },
                    onMove: model.moveAttachment,
                    isGeneratingAltText: isGeneratingAltTextForAll,
                    allowsAltTextGeneration: allowsComposerAltTextGeneration,
                    onAddAltTextToAll: { generateAltTextForAll(in: draft) }
                )

                if requiresAltText, draft.attachments.contains(where: { attachment in
                    attachment.altText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                }) {
                    Label("Add alt text to every image before posting.", systemImage: "exclamationmark.circle.fill")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }

            if draft.id != model.drafts.last?.id {
                Divider()
            }
        }
    }

    private var requiresAltText: Bool {
        settings.first?.requiresAltText ?? false
    }

    private var allowsComposerAltTextGeneration: Bool {
        settings.first?.allowsComposerAltTextGeneration ?? true
    }

    private var selectedThemeColor: Color {
        settings.first?.themeColor.color ?? .blue
    }

    private var errorBinding: Binding<Bool> {
        Binding(
            get: { model.errorMessage != nil },
            set: { if !$0 { model.errorMessage = nil } }
        )
    }

    private var composerErrorTitle: LocalizedStringKey {
        model.errorMessage?.contains("publish") == true
            ? "Couldn’t Publish \(terms.post.rawValue)"
            : "Couldn’t Add Attachment"
    }

    private func importPhotos(_ items: [PhotosPickerItem]) async {
        let selectedItems = Array(items.prefix(max(0, PostComposerModel.maximumImageCount - model.activeAttachmentCount)))
        beginImagePreparation(count: selectedItems.count)
        defer { finishImagePreparation() }
        for item in selectedItems {
            guard let data = try? await item.loadTransferable(type: Data.self) else { continue }
            let mimeType = item.supportedContentTypes.first?.preferredMIMEType ?? "image/jpeg"
            guard let image = await prepareImage(data, mimeType: mimeType) else {
                model.errorMessage = "The Social Wire couldn’t prepare that image for upload."
                continue
            }
            model.addImage(data: image.data, mimeType: image.mimeType)
            imagePreparationCompleted += 1
        }
        photoItems = []
    }

    private func importFiles(_ result: Result<[URL], any Error>) async {
        guard case .success(let urls) = result else {
            model.errorMessage = "The Social Wire couldn’t read the selected file."
            return
        }
        let selectedURLs = Array(urls.prefix(max(0, PostComposerModel.maximumImageCount - model.activeAttachmentCount)))
        beginImagePreparation(count: selectedURLs.count)
        defer { finishImagePreparation() }
        for url in selectedURLs {
            let accessed = url.startAccessingSecurityScopedResource()
            defer { if accessed { url.stopAccessingSecurityScopedResource() } }
            guard let data = try? Data(contentsOf: url) else { continue }
            let mimeType = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "image/jpeg"
            guard let image = await prepareImage(data, mimeType: mimeType) else {
                model.errorMessage = "The Social Wire couldn’t prepare that image for upload."
                continue
            }
            model.addImage(data: image.data, mimeType: image.mimeType)
            imagePreparationCompleted += 1
        }
    }

    private func importGIF(_ gif: KlipyGIF) async {
        guard let (data, _) = try? await URLSession.shared.data(from: gif.previewURL) else {
            model.errorMessage = "The Social Wire couldn’t download that GIF."
            return
        }
        model.addGIF(gif, previewData: data)
    }

    private func generateAltTextForAll(in draft: PostComposerModel.Draft) {
        guard !isGeneratingAltTextForAll else { return }
        isGeneratingAltTextForAll = true
        Task {
            defer { isGeneratingAltTextForAll = false }
            for attachment in draft.attachments where attachment.altText.isEmpty {
                do {
                    let altText = try await FoundationModelService().altText(
                        for: attachment.data,
                        mimeType: attachment.mimeType
                    )
                    model.updateAltText(altText, for: attachment.id)
                } catch is CancellationError {
                    return
                } catch {
                    model.errorMessage = error.localizedDescription
                    return
                }
            }
        }
    }

    private func prepareImage(_ data: Data, mimeType: String) async -> (data: Data, mimeType: String)? {
        await Task.detached(priority: .userInitiated) {
            ComposerImageProcessor.prepare(data, mimeType: mimeType)
        }.value
    }

    private func beginImagePreparation(count: Int) {
        imagePreparationCompleted = 0
        imagePreparationTotal = count
    }

    private func finishImagePreparation() {
        imagePreparationCompleted = 0
        imagePreparationTotal = 0
    }
}
