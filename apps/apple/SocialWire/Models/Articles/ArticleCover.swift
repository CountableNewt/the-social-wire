import Foundation
import ImageIO
import UniformTypeIdentifiers

struct ArticleCover {
    enum Change {
        case keep
        case remove
        case replace(ArticleCover)
    }

    let id = UUID().uuidString.lowercased()
    private let attachmentID = UUID().uuidString.lowercased()
    let data: Data
    let mimeType: String
    let name: String
    let preview: CGImage
    private let width: Int
    private let height: Int

    init(data: Data, name: String) throws {
        guard data.count <= 1_000_000, !name.isEmpty,
              let source = CGImageSourceCreateWithData(data as CFData, nil),
              let type = CGImageSourceGetType(source),
              let mime = UTType(type as String)?.preferredMIMEType,
              ["image/jpeg", "image/png", "image/gif", "image/webp"].contains(mime),
              let size = ComposerImageProcessor.pixelDimensions(of: data),
              size.width <= 100_000, size.height <= 100_000,
              let preview = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: 720
              ] as CFDictionary) else {
            throw SocialWireError.badResponse("Choose a JPEG, PNG, GIF, or WebP Image up to 1 MB.")
        }
        self.data = data
        self.name = name
        self.mimeType = mime
        self.preview = preview
        self.width = size.width
        self.height = size.height
    }

    var descriptor: JSONValue {
        .object(["id": .string(id), "alt": .string(""), "name": .string(name),
                 "width": .number(Double(width)), "height": .number(Double(height)), "mimeType": .string(mimeType)])
    }

    func binding(hash: String) -> JSONValue {
        .object(["localAssetId": .string(id), "asset": .object([
            "assetId": .string(attachmentID), "kind": .string("photo"), "state": .string("ready"),
            "name": .string(name), "contentType": .string(mimeType), "byteLength": .number(Double(data.count)),
            "sha256": .string(hash)
        ])])
    }

    @MainActor
    static func load(_ draft: PrivateArticleDraft, reader: PrivateArticleDraftReader) async throws -> ArticleCover? {
        guard let selected = draft.payload["coverAssetId"] else { return nil }
        let descriptors = draft.payload["assets"]?.array?.filter { $0.object?["id"] == selected }
        let bindings = draft.attachments.filter { $0.object?["localAssetId"] == selected }
        let invalid = SocialWireError.badResponse("The Cover Image Could Not Be Verified.")
        guard let key = selected.string, UUID(uuidString: key) != nil,
              descriptors?.count == 1, let descriptor = descriptors?.first?.object,
              bindings.count == 1, let file = bindings.first?.object?["asset"]?.object,
              UUID(uuidString: file["assetId"]?.string ?? "") != nil,
              file["state"] == .string("ready"), file["kind"] == .string("photo"),
              let name = file["name"]?.string, descriptor["name"] == .string(name),
              case let .number(length) = file["byteLength"], length <= 1_000_000 else { throw invalid }
        let data = try await reader.readFile(id: draft.id, file: file)
        let cover = try ArticleCover(data: data, name: name)
        guard descriptor["mimeType"] == .string(cover.mimeType),
              file["contentType"] == .string(cover.mimeType) else { throw invalid }
        return cover
    }
}
