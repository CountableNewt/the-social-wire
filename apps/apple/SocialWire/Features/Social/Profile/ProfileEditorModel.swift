import Foundation
import Observation

@MainActor
@Observable
final class ProfileEditorModel {
    var displayName = ""
    var bio = ""
    var pronouns = ""
    var website = ""
    private(set) var isLoading = true
    private(set) var isSaving = false
    private(set) var isLoaded = false
    private(set) var savedRecord: [String: JSONValue]?
    var errorMessage: String?
    private var original: [String: JSONValue] = [:]
    private var cid: String?
    private var identity: UUID?

    func load(appModel: SocialWireAppModel, did: String) async {
        let identity = appModel.authService.loginIdentity
        self.identity = identity
        isLoading = true
        defer { isLoading = false }
        do {
            let record: RepoRecord<[String: JSONValue]>? = try await appModel.xrpc.authorizedRepoGetRecord(
                collection: "app.bsky.actor.profile", rkey: "self", expectedViewer: did)
            guard appModel.authService.loginIdentity == identity, appModel.viewerDID == did, !Task.isCancelled else { return }
            original = record?.value ?? ["$type": .string("app.bsky.actor.profile")]
            cid = record?.cid
            displayName = original["displayName"]?.string ?? ""
            bio = original["description"]?.string ?? ""
            pronouns = original["pronouns"]?.string ?? ""
            website = original["website"]?.string ?? ""
            isLoaded = true
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    static func editedRecord(_ original: [String: JSONValue], displayName: String, bio: String,
                             pronouns: String, website: String) throws -> [String: JSONValue] {
        guard displayName.count <= 64, bio.count <= 256, pronouns.count <= 20,
              displayName.utf8.count <= 640, bio.utf8.count <= 2560, pronouns.utf8.count <= 200 else {
            throw SocialWireError.badResponse("Use Up To 64 Characters For Your Name, 256 For Your Bio, And 20 For Pronouns.")
        }
        if !website.isEmpty {
            guard let url = URL(string: website), ["http", "https"].contains(url.scheme),
                  url.host != nil, url.user == nil, url.password == nil else {
                throw SocialWireError.badResponse("Enter A Complete Website URL Starting With https://.")
            }
        }
        var record = original
        record["$type"] = .string("app.bsky.actor.profile")
        for (key, value) in ["displayName": displayName, "description": bio, "pronouns": pronouns, "website": website] {
            if value.isEmpty { record.removeValue(forKey: key) }
            else { record[key] = .string(value) }
        }
        return record
    }

    func save(appModel: SocialWireAppModel, did: String, images: [String: Data], removedImages: Set<String>) async -> Bool {
        guard isLoaded, !isSaving else { return false }
        isSaving = true
        errorMessage = nil
        defer { isSaving = false }
        do {
            func checkOwner() throws {
                guard appModel.viewerDID == did, appModel.authService.loginIdentity == identity else {
                    throw SocialWireError.badResponse("Your Account Changed. Reopen The Profile Editor.")
                }
                try Task.checkCancellation()
            }
            try checkOwner()
            var record = try Self.editedRecord(original, displayName: displayName, bio: bio, pronouns: pronouns, website: website)
            for key in removedImages { record.removeValue(forKey: key) }
            for (key, data) in images {
                try checkOwner()
                let mimeType: String
                if data.starts(with: [0xFF, 0xD8, 0xFF]) { mimeType = "image/jpeg" }
                else if data.starts(with: [0x89, 0x50, 0x4E, 0x47]) { mimeType = "image/png" }
                else { throw SocialWireError.badResponse("Choose A JPEG Or PNG Image.") }
                guard data.count <= 1_000_000 else { throw SocialWireError.badResponse("Profile Images Must Be Smaller Than 1 MB.") }
                let blob = try await appModel.xrpc.socialUploadBlobData(data: data, mimeType: mimeType, expectedViewer: did)
                try checkOwner()
                let response = try JSONDecoder().decode([String: JSONValue].self, from: blob)
                guard let value = response["blob"] else { throw SocialWireError.badResponse("Image Upload Failed.") }
                record[key] = value
            }
            try checkOwner()
            // Compare-and-swap preserves edits made on another client while this form was open.
            let body: [String: JSONValue] = [
                "repo": .string(did), "collection": .string("app.bsky.actor.profile"), "rkey": .string("self"),
                "record": .object(record), "swapRecord": cid.map(JSONValue.string) ?? .null
            ]
            _ = try await appModel.xrpc.socialPDSPostData(method: "com.atproto.repo.putRecord",
                body: JSONEncoder().encode(body), expectedViewer: did)
            try checkOwner()
            savedRecord = record
            return true
        } catch {
            errorMessage = error.localizedDescription
            return false
        }
    }
}
