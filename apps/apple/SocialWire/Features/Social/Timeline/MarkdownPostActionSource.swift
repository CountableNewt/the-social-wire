import Feeds
import Foundation

/// QuillKit owns media uploads and threading; Social Wire keeps Markdown source in post records.
struct MarkdownPostActionSource: PostActionSource {
    let sessionDID: ATProtoPostActionSource.SessionDID
    let procedure: ATProtoPostActionSource.Procedure
    let blobUpload: ATProtoPostActionSource.BlobUpload?

    private var base: ATProtoPostActionSource {
        ATProtoPostActionSource(sessionDID: sessionDID, procedure: procedure, blobUpload: blobUpload)
    }

    private func source(_ drafts: [PostThreadDraft], inlineQuotes: [TimelinePost?] = [], topicTag: String? = nil) -> ATProtoPostActionSource {
        let records = MarkdownPostDraftQueue(drafts: drafts, inlineQuotes: inlineQuotes, topicTag: topicTag)
        let procedure = procedure
        return ATProtoPostActionSource(sessionDID: sessionDID, procedure: { method, data in
            let body = try await records.preservingSource(in: data, method: method)
            return try await procedure(method, body)
        }, blobUpload: blobUpload)
    }

    /// QuillKit returns Void for a thread. Capture its createRecord receipt so the
    /// next author can reply through a different authenticated source.
    @MainActor
    func publish(
        _ draft: PostThreadDraft,
        context: PostComposerModel.Context,
        inlineQuote: TimelinePost? = nil,
        topicTag: String? = nil
    ) async throws -> TimelinePost {
        let receipt = PostReceipt()
        let did = try await sessionDID()
        let writer = MarkdownPostActionSource(sessionDID: { did }, procedure: { method, body in
            let response = try await procedure(method, body)
            if method == "com.atproto.repo.createRecord" {
                try await receipt.capture(response)
            }
            return response
        }, blobUpload: blobUpload)
        var rootURI: String?
        var rootCID: String?
        switch context {
        case .post:
            try await writer.source([draft], inlineQuotes: [inlineQuote], topicTag: topicTag).createThread([draft])
        case .quote(let post):
            try await writer.source([draft], topicTag: topicTag).createQuoteThread([draft], quoting: post)
        case .reply(let post):
            try await writer.source([draft], inlineQuotes: [inlineQuote]).createReplyThread([draft], to: post)
            rootURI = post.replyRootURI ?? post.uri
            rootCID = post.replyRootCID ?? post.cid
        }
        guard let reference = await receipt.reference else { throw URLError(.badServerResponse) }
        return TimelinePost(uri: reference.uri, cid: reference.cid, author: TimelineAuthor(did: did, handle: did),
                            text: draft.text, createdAt: Date(), replyRootURI: rootURI, replyRootCID: rootCID)
    }

    func like(_ post: TimelinePost) async throws -> String { try await base.like(post) }
    func unlike(recordURI: String) async throws { try await base.unlike(recordURI: recordURI) }
    func repost(_ post: TimelinePost) async throws -> String { try await base.repost(post) }
    func undoRepost(recordURI: String) async throws { try await base.undoRepost(recordURI: recordURI) }
    func reply(text: String, mentions: [String: String], to post: TimelinePost) async throws {
        try await source([PostThreadDraft(text: text, mentions: mentions)]).reply(text: text, mentions: mentions, to: post)
    }
    func quote(text: String, mentions: [String: String], post: TimelinePost) async throws {
        try await source([PostThreadDraft(text: text, mentions: mentions)]).quote(text: text, mentions: mentions, post: post)
    }
    func createPost(text: String, mentions: [String: String], images: [PostImageAttachment]) async throws {
        try await source([PostThreadDraft(text: text, mentions: mentions)]).createPost(text: text, mentions: mentions, images: images)
    }
    func createThread(_ drafts: [PostThreadDraft]) async throws { try await source(drafts).createThread(drafts) }
    func createReplyThread(_ drafts: [PostThreadDraft], to post: TimelinePost) async throws { try await source(drafts).createReplyThread(drafts, to: post) }
    func createQuoteThread(_ drafts: [PostThreadDraft], quoting post: TimelinePost) async throws { try await source(drafts).createQuoteThread(drafts, quoting: post) }
}

private actor PostReceipt {
    private(set) var reference: SocialPostReference?

    func capture(_ response: Data) throws {
        reference = try JSONDecoder().decode(SocialPostReference.self, from: response)
    }
}

private actor MarkdownPostDraftQueue {
    let drafts: [PostThreadDraft]
    let inlineQuotes: [TimelinePost?]
    let topicTag: String?
    private var index = 0
    init(drafts: [PostThreadDraft], inlineQuotes: [TimelinePost?] = [], topicTag: String? = nil) {
        self.drafts = drafts
        self.inlineQuotes = inlineQuotes
        self.topicTag = topicTag
    }

    func preservingSource(in data: Data, method: String) throws -> Data {
        guard method == "com.atproto.repo.createRecord", index < drafts.count else { return data }
        var envelope = try JSONDecoder().decode([String: JSONValue].self, from: data)
        guard envelope["collection"]?.string == "app.bsky.feed.post", var record = envelope["record"]?.object else { return data }
        let draft = drafts[index]
        let text = draft.text.trimmingCharacters(in: .whitespacesAndNewlines)
        record["text"] = .string(text)
        record["facets"] = .array(PostManagementClient.sourceFacets(text, mentions: draft.mentions))
        if index < inlineQuotes.count, let quoted = inlineQuotes[index] {
            let quoteEmbed: JSONValue = .object([
                "$type": .string("app.bsky.embed.record"),
                "record": .object([
                    "uri": .string(quoted.uri),
                    "cid": .string(quoted.cid),
                ]),
            ])
            if let existingEmbed = record["embed"],
               let existingType = existingEmbed.object?["$type"]?.string,
               !existingType.hasPrefix("app.bsky.embed.record") {
                record["embed"] = .object([
                    "$type": .string("app.bsky.embed.recordWithMedia"),
                    "record": quoteEmbed,
                    "media": existingEmbed,
                ])
            } else if record["embed"] == nil {
                record["embed"] = quoteEmbed
            }
        }
        if index == 0, record["reply"] == nil, let topicTag {
            let existing = record["tags"]?.array?.compactMap(\.string) ?? []
            let merged = EuroskyTopicTag.merge(existingTags: existing, topic: topicTag)
            if !merged.isEmpty {
                record["tags"] = .array(merged.map(JSONValue.string))
            }
        }
        envelope["record"] = .object(record)
        index += 1
        return try JSONEncoder().encode(envelope)
    }
}
