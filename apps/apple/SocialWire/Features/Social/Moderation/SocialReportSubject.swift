import Foundation

enum SocialReportSubject: Hashable, Identifiable, Sendable {
    case account(did: String)
    case post(uri: String, cid: String)
    case conversation(did: String, id: String)
    case message(did: String, conversationID: String, id: String)

    var id: Self { self }

    var title: LocalizedStringResource {
        switch self {
        case .account: "Report Account"
        case .post: "Report Post"
        case .conversation: "Report Conversation"
        case .message: "Report Message"
        }
    }

    /// The `subject` union of `com.atproto.moderation.createReport`.
    var payload: [String: String] {
        switch self {
        case let .account(did):
            ["$type": "com.atproto.admin.defs#repoRef", "did": did]
        case let .post(uri, cid):
            ["$type": "com.atproto.repo.strongRef", "uri": uri, "cid": cid]
        case let .conversation(did, id):
            ["$type": "chat.bsky.convo.defs#convoRef", "did": did, "convoId": id]
        case let .message(did, conversationID, id):
            ["$type": "chat.bsky.convo.defs#messageRef", "did": did, "convoId": conversationID, "messageId": id]
        }
    }
}
