import Feeds
import Foundation
import Observation

@MainActor
@Observable
final class PostComposerModel {
    static let maximumImageCount = 10
    static let maximumCharacterCount = 300

    enum Context {
        case post
        case reply(TimelinePost)
        case quote(TimelinePost)

        var referencedPost: TimelinePost? {
            switch self {
            case .post: nil
            case .reply(let post), .quote(let post): post
            }
        }
    }

    struct Attachment: Identifiable, Equatable {
        let id = UUID()
        let data: Data
        let mimeType: String
        let width: Int
        let height: Int
        var altText: String
        var sourceURL: URL? = nil
        var sourceTitle: String = ""
        var thumbnailData: Data? = nil
    }

    struct Draft: Identifiable {
        let id = UUID()
        var postingAccountDID: String?
        var text = ""
        var mentions: [String: String] = [:]
        var attachments: [Attachment] = []
        var linkPreview: TimelineExternalEmbed?
        var externalAttachment: PostExternalAttachment?
        var dismissedPreviewURL: URL?
        var quotedPost: TimelinePost?
        var quotedPostSource: String?
        var dismissedQuoteSource: String?
    }

    private(set) var drafts: [Draft]
    private(set) var activeDraftID: UUID
    private(set) var publishedCount = 0
    private var replyToPublishedPost: TimelinePost?
    let context: Context
    private(set) var topicDraft: EuroskyTopicDraft = .empty
    let startedFromFeedURI: String?
    private(set) var isSending = false
    private(set) var didPost = false
    var errorMessage: String?

    init(
        context: Context = .post,
        postingAccountDID: String? = nil,
        initialTopic: String? = nil,
        startedFromFeedURI: String? = nil
    ) {
        var draft = Draft()
        draft.postingAccountDID = postingAccountDID
        drafts = [draft]
        activeDraftID = draft.id
        self.context = context
        self.startedFromFeedURI = startedFromFeedURI
        if case .post = context, let initialTopic {
            topicDraft.applyStartingTopic(initialTopic)
        }
    }

    var allowsTopic: Bool {
        if case .post = context { return true }
        return false
    }

    func setTopic(_ value: String) {
        guard allowsTopic else { return }
        topicDraft.choose(value)
    }

    func applyKnownTopicSpelling(_ displayName: String) {
        guard allowsTopic else { return }
        topicDraft.applyKnownSpelling(displayName)
    }

    func resolveFeedTopic(using client: EuroskyTopicsClient = .shared) async {
        guard allowsTopic, topicDraft.followsHashtag, let feedURI = startedFromFeedURI else { return }
        if let topic = try? await client.topic(forFeedURI: feedURI) {
            topicDraft.applyStartingTopic(topic.displayName)
        }
    }

    var activeAttachmentCount: Int {
        drafts.first { $0.id == activeDraftID }?.attachments.count ?? 0
    }

    var canPost: Bool {
        canPost(requiringAltText: false)
    }

    func canPost(requiringAltText: Bool) -> Bool {
        drafts.enumerated().allSatisfy { index, draft in
            let hasContent = !draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                || !draft.attachments.isEmpty
            let isEmptyQuote: Bool
            if !hasContent && draft.quotedPost != nil {
                isEmptyQuote = true
            } else if index == 0, !hasContent, case .quote = context {
                isEmptyQuote = true
            } else {
                isEmptyQuote = false
            }
            let hasRequiredAltText = !requiringAltText || draft.attachments.allSatisfy {
                !$0.altText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            }
            return (hasContent || isEmptyQuote)
                && draft.text.count <= Self.maximumCharacterCount
                && hasRequiredAltText
        }
    }

    func text(for draftID: UUID) -> String {
        drafts.first { $0.id == draftID }?.text ?? ""
    }

    func mentions(for draftID: UUID) -> [String: String] {
        drafts.first { $0.id == draftID }?.mentions ?? [:]
    }

    func linkPreview(for draftID: UUID) -> TimelineExternalEmbed? {
        drafts.first { $0.id == draftID }?.linkPreview
    }

    func quotedPost(for draftID: UUID) -> TimelinePost? {
        drafts.first { $0.id == draftID }?.quotedPost
    }

    func updateText(_ text: String, for draftID: UUID) {
        guard let index = drafts.firstIndex(where: { $0.id == draftID }) else { return }
        drafts[index].text = text
        if index == 0, allowsTopic {
            topicDraft.followFirstHashtag(in: text)
        }
        let quoteLink = allowsInlineQuote(for: index) ? BlueskyPostLink.first(in: text) : nil
        if quoteLink?.rawValue != drafts[index].dismissedQuoteSource {
            drafts[index].dismissedQuoteSource = nil
        }
        let excludedURL = quoteLink?.url
        let url = externalURL(in: text, excluding: excludedURL)
        if url != drafts[index].dismissedPreviewURL {
            drafts[index].dismissedPreviewURL = nil
        }
        if url != drafts[index].externalAttachment?.uri {
            drafts[index].linkPreview = nil
            drafts[index].externalAttachment = nil
        }
    }

    func removeLinkPreview(for draftID: UUID) {
        guard let index = drafts.firstIndex(where: { $0.id == draftID }) else { return }
        let quoteURL = allowsInlineQuote(for: index) ? BlueskyPostLink.first(in: drafts[index].text)?.url : nil
        drafts[index].dismissedPreviewURL = drafts[index].externalAttachment?.uri
            ?? externalURL(in: drafts[index].text, excluding: quoteURL)
        drafts[index].linkPreview = nil
        drafts[index].externalAttachment = nil
    }

    func removeQuotedPost(for draftID: UUID) {
        guard let index = drafts.firstIndex(where: { $0.id == draftID }) else { return }
        let quoteLink = BlueskyPostLink.first(in: drafts[index].text)
        let source = quoteLink?.rawValue ?? drafts[index].quotedPostSource
        drafts[index].dismissedQuoteSource = source
        drafts[index].quotedPost = nil
        drafts[index].quotedPostSource = nil
        if let sourceURL = quoteLink?.url, drafts[index].externalAttachment?.uri == sourceURL {
            drafts[index].linkPreview = nil
            drafts[index].externalAttachment = nil
        }
    }

    func setMention(handle: String, did: String, for draftID: UUID) {
        guard let index = drafts.firstIndex(where: { $0.id == draftID }) else { return }
        drafts[index].mentions[handle] = did
    }

    func activate(_ draftID: UUID) {
        activeDraftID = draftID
    }

    func setPostingAccount(_ did: String?, for draftID: UUID) {
        guard let index = drafts.firstIndex(where: { $0.id == draftID }), index >= publishedCount else { return }
        drafts[index].postingAccountDID = did
    }

    func addDraft() {
        let draft = Draft(postingAccountDID: drafts.last?.postingAccountDID)
        drafts.append(draft)
        activeDraftID = draft.id
    }

    func addImage(data: Data, mimeType: String, altText: String = "") {
        guard let index = drafts.firstIndex(where: { $0.id == activeDraftID }) else { return }
        guard !drafts[index].attachments.contains(where: { $0.sourceURL != nil }) else {
            errorMessage = "GIFs and photos can’t be attached to the same post. Add another post or remove the GIF first."
            return
        }
        guard drafts[index].attachments.count < Self.maximumImageCount else {
            errorMessage = "You can attach up to 10 images."
            return
        }
        let size = ComposerImageProcessor.pixelDimensions(of: data)
        drafts[index].attachments.append(Attachment(
            data: data,
            mimeType: mimeType,
            width: size?.width ?? 1,
            height: size?.height ?? 1,
            altText: altText
        ))
        drafts[index].linkPreview = nil
        drafts[index].externalAttachment = nil
    }

    func addGIF(_ gif: KlipyGIF, previewData: Data) {
        guard let index = drafts.firstIndex(where: { $0.id == activeDraftID }) else { return }
        guard drafts[index].attachments.isEmpty else {
            errorMessage = "A GIF needs its own post. Add another post or remove the existing attachments first."
            return
        }
        guard let preview = ComposerImageProcessor.pixelDimensions(of: previewData),
              let thumbnail = ComposerImageProcessor.prepareCardThumbnail(previewData, mimeType: "image/gif") else {
            errorMessage = "The Social Wire couldn’t prepare that GIF’s preview."
            return
        }
        let width = gif.width.flatMap { $0 > 0 ? $0 : nil }
            ?? preview.width
        let height = gif.height.flatMap { $0 > 0 ? $0 : nil }
            ?? preview.height
        var resolvedGIF = gif
        resolvedGIF.width = width
        resolvedGIF.height = height
        drafts[index].attachments.append(Attachment(
            data: previewData,
            mimeType: "image/gif",
            width: width,
            height: height,
            altText: gif.description,
            sourceURL: resolvedGIF.externalURL,
            sourceTitle: gif.description.isEmpty ? gif.title : gif.description,
            thumbnailData: thumbnail.data
        ))
        drafts[index].linkPreview = nil
        drafts[index].externalAttachment = nil
    }

    func remove(_ attachment: Attachment) {
        for index in drafts.indices {
            drafts[index].attachments.removeAll { $0.id == attachment.id }
        }
    }

    func moveAttachment(from sourceID: UUID, before destinationID: UUID) {
        for draftIndex in drafts.indices {
            guard let sourceIndex = drafts[draftIndex].attachments.firstIndex(where: { $0.id == sourceID }),
                  drafts[draftIndex].attachments.contains(where: { $0.id == destinationID }) else { continue }
            let attachment = drafts[draftIndex].attachments.remove(at: sourceIndex)
            guard let destinationIndex = drafts[draftIndex].attachments.firstIndex(where: { $0.id == destinationID }) else {
                drafts[draftIndex].attachments.append(attachment)
                return
            }
            drafts[draftIndex].attachments.insert(attachment, at: destinationIndex)
            return
        }
    }

    func updateAltText(_ altText: String, for attachmentID: UUID) {
        for draftIndex in drafts.indices {
            guard let attachmentIndex = drafts[draftIndex].attachments.firstIndex(where: { $0.id == attachmentID }) else {
                continue
            }
            drafts[draftIndex].attachments[attachmentIndex].altText = altText
            return
        }
    }

    func resolveLinkPreview(
        for draftID: UUID,
        using resolver: AppServices.LinkPreviewResolver,
        quotedPostResolver: AppServices.QuotedPostResolver? = nil
    ) async {
        guard let index = drafts.firstIndex(where: { $0.id == draftID }) else { return }

        var excludedLinkURL: URL?
        if allowsInlineQuote(for: index), let quoteLink = BlueskyPostLink.first(in: drafts[index].text) {
            if drafts[index].dismissedQuoteSource == quoteLink.rawValue {
                excludedLinkURL = quoteLink.url
            } else if drafts[index].quotedPostSource == quoteLink.rawValue && drafts[index].quotedPost != nil {
                excludedLinkURL = quoteLink.url
            } else if let quotedPostResolver {
                try? await Task.sleep(for: .milliseconds(350))
                guard !Task.isCancelled else { return }
                let resolvedPost = await quotedPostResolver(quoteLink)
                guard !Task.isCancelled,
                      let currentIndex = drafts.firstIndex(where: { $0.id == draftID }),
                      drafts[currentIndex].dismissedQuoteSource != quoteLink.rawValue,
                      BlueskyPostLink.first(in: drafts[currentIndex].text)?.rawValue == quoteLink.rawValue else {
                    return
                }
                if let resolvedPost {
                    drafts[currentIndex].quotedPost = resolvedPost
                    drafts[currentIndex].quotedPostSource = quoteLink.rawValue
                    if let quoteURL = quoteLink.url, drafts[currentIndex].externalAttachment?.uri == quoteURL {
                        drafts[currentIndex].linkPreview = nil
                        drafts[currentIndex].externalAttachment = nil
                    }
                    excludedLinkURL = quoteLink.url
                }
            }
        }

        guard let currentIndex = drafts.firstIndex(where: { $0.id == draftID }),
              drafts[currentIndex].attachments.isEmpty,
              let url = externalURL(in: drafts[currentIndex].text, excluding: excludedLinkURL) else {
            return
        }
        if drafts[currentIndex].externalAttachment?.uri == url || drafts[currentIndex].dismissedPreviewURL == url { return }

        try? await Task.sleep(for: .milliseconds(500))
        guard !Task.isCancelled,
              let preview = await resolver(url),
              let latestIndex = drafts.firstIndex(where: { $0.id == draftID }),
              drafts[latestIndex].attachments.isEmpty,
              drafts[latestIndex].dismissedPreviewURL != url,
              externalURL(in: drafts[latestIndex].text, excluding: excludedLinkURL) == url else { return }
        drafts[latestIndex].linkPreview = preview.embed
        drafts[latestIndex].externalAttachment = preview.attachment
    }

    func send(
        using sourceForAccount: (String?) throws -> MarkdownPostActionSource,
        requiringAltText: Bool = false,
        quotedPostResolver: AppServices.QuotedPostResolver? = nil
    ) async {
        guard canPost(requiringAltText: requiringAltText), !isSending else { return }
        isSending = true
        defer { isSending = false }
        do {
            if let quotedPostResolver {
                for index in drafts.indices where index >= publishedCount && allowsInlineQuote(for: index) {
                    guard let quoteLink = BlueskyPostLink.first(in: drafts[index].text),
                          drafts[index].dismissedQuoteSource != quoteLink.rawValue,
                          drafts[index].quotedPostSource != quoteLink.rawValue || drafts[index].quotedPost == nil else {
                        continue
                    }
                    if let resolvedPost = await quotedPostResolver(quoteLink) {
                        drafts[index].quotedPost = resolvedPost
                        drafts[index].quotedPostSource = quoteLink.rawValue
                        if let quoteURL = quoteLink.url, drafts[index].externalAttachment?.uri == quoteURL {
                            drafts[index].linkPreview = nil
                            drafts[index].externalAttachment = nil
                        }
                    }
                }
            }
            let records = threadDrafts
            let accounts = drafts.map(\.postingAccountDID)
            // Resolve every remaining author before making the first write.
            let sources = try accounts.dropFirst(publishedCount).map(sourceForAccount)
            for source in sources {
                let nextContext = replyToPublishedPost.map(Context.reply) ?? context
                let inlineQuote = allowsInlineQuote(for: publishedCount) ? drafts[publishedCount].quotedPost : nil
                let rootTopic = (publishedCount == 0 && allowsTopic) ? topicDraft.value.trimmingCharacters(in: .whitespacesAndNewlines) : nil
                replyToPublishedPost = try await source.publish(
                    records[publishedCount],
                    context: nextContext,
                    inlineQuote: inlineQuote,
                    topicTag: rootTopic?.isEmpty == false ? rootTopic : nil
                )
                publishedCount += 1
            }
            didPost = true
        } catch {
            activeDraftID = drafts[publishedCount].id
            errorMessage = "The Social Wire couldn’t publish this post. \(error.localizedDescription)"
        }
    }

    var threadDrafts: [PostThreadDraft] {
        drafts.map { draft in
            let gif = draft.attachments.first { $0.sourceURL != nil }
            let external: PostExternalAttachment?
            if let gif, let uri = gif.sourceURL {
                external = PostExternalAttachment(
                    uri: uri,
                    title: gif.sourceTitle,
                    description: (gif.altText == gif.sourceTitle ? "ALT: " : "Alt: ") + gif.altText,
                    thumbnailData: gif.thumbnailData,
                    thumbnailMimeType: gif.thumbnailData == nil ? nil : "image/jpeg"
                )
            } else {
                external = draft.attachments.isEmpty ? draft.externalAttachment : nil
            }
            return PostThreadDraft(
                text: draft.text.trimmingCharacters(in: .whitespacesAndNewlines),
                mentions: draft.mentions,
                images: draft.attachments.filter { $0.sourceURL == nil }.map {
                    PostImageAttachment(
                        data: $0.data,
                        mimeType: $0.mimeType,
                        altText: $0.altText,
                        width: $0.width,
                        height: $0.height
                    )
                },
                external: external
            )
        }
    }

    private func allowsInlineQuote(for index: Int) -> Bool {
        if index == 0, case .quote = context {
            return false
        }
        return true
    }

    private func externalURL(in text: String, excluding excludedURL: URL? = nil) -> URL? {
        guard let expression = try? NSRegularExpression(pattern: #"https?:\/\/[^\s<>`]+"#) else { return nil }
        let matches = expression.matches(in: text, range: NSRange(text.startIndex..., in: text))
        for match in matches {
            guard let range = Range(match.range, in: text) else { continue }
            let value = text[range].trimmingCharacters(in: CharacterSet(charactersIn: ".,;:!?)]}"))
            guard let url = URL(string: value) else { continue }
            if let excludedURL, url == excludedURL { continue }
            return url
        }
        return nil
    }
}
