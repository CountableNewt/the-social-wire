import Foundation

struct PrivateArticleDraft: Identifiable {
    let id: String
    let title: String
    let markdown: String
    let updatedAt: String
    let revision: Int
    let payload: [String: JSONValue]
    let attachments: [JSONValue]

    var isLocked: Bool {
        ["publishedUri", "scheduleRecordKey", "publishingRecordKey"].contains {
            !(payload[$0]?.string ?? "").isEmpty
        }
    }
}
