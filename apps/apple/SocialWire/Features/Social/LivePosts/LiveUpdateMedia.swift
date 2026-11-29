import CryptoKit
import Foundation

/// Attachments for one live update: up to four images, or one GIF. Mirrors web
/// `PreparedLivePostMedia` so events written from iOS validate on web.
struct LiveUpdateMedia {
    struct Image {
        let data: Data
        let mimeType: String
        let alt: String
        let width: Int
        let height: Int
    }

    var images: [Image] = []
    var gif: (url: URL, alt: String)?

    static let maximumImageBytes = 2_000_000
    static let imageTypes: Set<String> = ["image/jpeg", "image/png", "image/webp"]

    var isEmpty: Bool { images.isEmpty && gif == nil }

    func validate() throws {
        guard images.count <= 4 else { throw LivePostError.invalidMedia("Choose at most four images.") }
        guard images.isEmpty || gif == nil else { throw LivePostError.invalidMedia("Choose images or a GIF for each update.") }
        for image in images where !Self.imageTypes.contains(image.mimeType) || image.data.isEmpty || image.data.count > Self.maximumImageBytes {
            throw LivePostError.invalidMedia("Choose JPEG, PNG, or WebP images of at most 2 MB each.")
        }
        if let gif, gif.url.scheme != "https" || !gif.url.path.lowercased().hasSuffix(".gif") {
            throw LivePostError.invalidMedia("Choose a direct HTTPS GIF URL ending in .gif.")
        }
    }

    /// Identifies these attachments so a retried operation can't be reused for different media.
    var fingerprint: String? {
        guard !isEmpty else { return nil }
        let parts = images.map { image in
            "\(image.mimeType)|\(image.data.count)|\(image.alt)|" + Self.hex(SHA256.hash(data: image.data))
        } + (gif.map { ["gif|\($0.url.absoluteString)|\($0.alt)"] } ?? [])
        return Self.hex(SHA256.hash(data: Data(parts.joined(separator: "\n").utf8)))
    }

    private static func hex(_ digest: SHA256.Digest) -> String {
        digest.map { String(format: "%02x", $0) }.joined()
    }
}

/// Uploaded media as stored on the live event entry and referenced by the post and article.
struct PreparedLiveMedia {
    var pdsURL: String?
    var images: [(blob: JSONValue, alt: String, aspectRatio: (width: Int, height: Int))] = []
    var gif: (url: String, alt: String)?

    var entryValue: JSONValue {
        var object: [String: JSONValue] = [:]
        if let pdsURL { object["pdsUrl"] = .string(pdsURL) }
        if !images.isEmpty {
            object["images"] = .array(images.map { image in
                .object(["blob": image.blob, "alt": .string(image.alt),
                         "aspectRatio": .object(["width": .number(Double(image.aspectRatio.width)), "height": .number(Double(image.aspectRatio.height))])])
            })
        }
        if let gif { object["gif"] = .object(["url": .string(gif.url), "alt": .string(gif.alt)]) }
        return .object(object)
    }

    /// Web `livePostMediaEmbed`.
    var postEmbed: JSONValue? {
        if !images.isEmpty {
            return .object(["$type": .string("app.bsky.embed.images"), "images": .array(images.map { image in
                .object(["image": image.blob, "alt": .string(image.alt),
                         "aspectRatio": .object(["width": .number(Double(image.aspectRatio.width)), "height": .number(Double(image.aspectRatio.height))])])
            })])
        }
        if let gif {
            return .object(["$type": .string("app.bsky.embed.external"), "external": .object([
                "uri": .string(gif.url), "title": .string(gif.alt.isEmpty ? "GIF" : gif.alt), "description": .string(gif.alt),
            ])])
        }
        return nil
    }

    func blobCID(_ blob: JSONValue) -> String? {
        guard case .object(let object) = blob, case .object(let ref) = object["ref"], case .string(let link) = ref["$link"] else { return nil }
        return link
    }
}
