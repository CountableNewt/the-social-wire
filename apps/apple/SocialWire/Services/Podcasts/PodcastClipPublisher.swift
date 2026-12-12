import Foundation

/// Publishes a rendered clip to the viewer's own repository as
/// `app.thesocialwire.podcast.clip`, with the audio as a PDS blob.
@MainActor
struct PodcastClipPublisher {
    static let collection = "app.thesocialwire.podcast.clip"
    static let maximumAudioBytes = 20_000_000

    let xrpc: XRPCClient
    let viewer: String

    struct Published: Sendable {
        let uri: String
        let rkey: String
    }

    /// Private shows never expose their feed, catalog IDs, artwork or episode audio URL.
    func publish(audio: URL, episode: PodcastEpisode, show: PodcastShow?, showTitle: String, start: Double, end: Double,
                 title: String, note: String, transcript: [String]) async throws -> Published {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw SocialWireError.badResponse("Give The Clip A Title.") }
        guard trimmed.count <= 300 else { throw SocialWireError.badResponse("Clip Titles Can Be At Most 300 Characters.") }
        let data = try Data(contentsOf: audio)
        guard data.count <= Self.maximumAudioBytes else { throw SocialWireError.badResponse("This Clip Is Too Large To Publish.") }
        let blob = try await xrpc.uploadBlob(data: data, mimeType: "audio/mp4", expectedViewer: viewer)
        let isPrivate = episode.isPrivate || show?.isPrivate == true
        var showObject: [String: JSONValue] = ["title": .string(showTitle)]
        var episodeObject: [String: JSONValue] = ["title": .string(episode.title), "publishedAt": .string(episode.publishedAt)]
        if !isPrivate {
            if let show { showObject["id"] = .string(show.id) }
            if let feed = show?.feedUrl { showObject["feedUrl"] = .string(feed) }
            if let artwork = show?.artworkUrl { showObject["artworkUrl"] = .string(artwork) }
            episodeObject["id"] = .string(episode.id)
            if let guid = episode.guid { episodeObject["guid"] = .string(guid) }
        }
        var record: [String: JSONValue] = [
            "$type": .string(Self.collection), "show": .object(showObject), "episode": .object(episodeObject),
            "startMs": .number((start * 1000).rounded()), "endMs": .number((end * 1000).rounded()), "title": .string(trimmed),
            "audio": .object([
                "$type": .string("blob"), "ref": .object(["$link": .string(blob.reference.link)]),
                "mimeType": .string(blob.mimeType), "size": .number(Double(blob.size)),
            ]),
            "createdAt": .string(ISO8601DateFormatter().string(from: .now)),
        ]
        let text = note.trimmingCharacters(in: .whitespacesAndNewlines)
        if !text.isEmpty { record["text"] = .string(String(text.prefix(3000))) }
        if !transcript.isEmpty { record["transcript"] = .array(transcript.prefix(200).map { .string(String($0.prefix(1000))) }) }
        let rkey = DeterministicKeys.generateTID()
        let reference = try await xrpc.createRecordOnce(collection: Self.collection, rkey: rkey, record: record, expectedViewer: viewer)
        return Published(uri: reference.uri, rkey: rkey)
    }

    /// The web share page for a published clip.
    static func shareURL(did: String, rkey: String) -> URL? {
        var components = URLComponents(string: SocialWireAPIEnvironment.webBaseURLString)
        components?.path = "/clips/\(did)/\(rkey)"
        return components?.url
    }
}
