import Foundation

struct TealListeningStatus: Equatable, Sendable {
    static let collections = ["fm.teal.actor.status", "fm.teal.alpha.actor.status"]

    let trackName: String
    let artists: [String]
    let releaseName: String?
    let url: URL?
    let startedAt: Date
    let expiresAt: Date

    static func parse(_ record: JSONValue, collection: String, now: Date = .now) -> Self? {
        guard let value = record.object else { return nil }
        if let type = value["$type"]?.string, !collections.contains(type) || type != collection { return nil }
        let item = value["item"]?.object ?? value
        guard let trackName = trimmed(item["trackName"]), !trackName.isEmpty else { return nil }
        let started = timestamp(value["time"]) ?? timestamp(item["playedTime"]) ?? timestamp(item["time"])
        guard let expires = timestamp(value["expiry"]) ?? started?.addingTimeInterval(600), expires > now else { return nil }
        var artists = (item["artists"]?.array ?? []).compactMap { artist in
            trimmed(artist.object?["artistName"] ?? artist)
        }
        if artists.isEmpty { artists = (item["artistNames"]?.array ?? []).compactMap(trimmed) }
        if artists.isEmpty, let artist = trimmed(item["artistName"]) { artists = [artist] }
        return Self(trackName: trackName, artists: artists, releaseName: trimmed(item["releaseName"]),
                    url: safeURL(item["originUri"]) ?? safeURL(item["originUrl"]),
                    startedAt: started ?? expires.addingTimeInterval(-600), expiresAt: expires)
    }

    private static func trimmed(_ value: JSONValue?) -> String? {
        guard let text = value?.string?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
        return text
    }

    private static func timestamp(_ value: JSONValue?) -> Date? {
        let numeric: Double?
        switch value {
        case .number(let number): numeric = number
        case .string(let string):
            if let date = DateFormatters.date(from: string) { return date }
            numeric = Double(string)
        default: numeric = nil
        }
        guard let numeric, numeric.isFinite, numeric > 0 else { return nil }
        return Date(timeIntervalSince1970: numeric < 1_000_000_000_000 ? numeric : numeric / 1000)
    }

    private static func safeURL(_ value: JSONValue?) -> URL? {
        guard let raw = trimmed(value), let url = URL(string: raw),
              url.scheme == "https", url.host != nil, url.user == nil, url.password == nil else { return nil }
        return url
    }
}
