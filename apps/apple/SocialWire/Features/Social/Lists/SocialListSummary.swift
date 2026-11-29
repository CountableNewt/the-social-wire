import ATProtoCore
import Foundation

/// One row of `app.bsky.graph.getLists`: the fields the Lists screen shows.
struct SocialListSummary: Decodable, Identifiable, Hashable {
    let uri: String
    let name: String
    let purpose: String
    let description: String?
    let avatar: URL?
    let listItemCount: Int?

    var id: String { uri }

    var atURI: ATProtoCore.ATURI? { try? ATProtoCore.ATURI(uri) }

    /// Curation lists are feeds of their members' posts; moderation lists only block or mute.
    var isCurationList: Bool { purpose == "app.bsky.graph.defs#curatelist" }

    var purposeTitle: LocalizedStringResource {
        switch purpose {
        case "app.bsky.graph.defs#modlist": "Moderation List"
        case "app.bsky.graph.defs#referencelist": "Reference List"
        default: "User List"
        }
    }
}
