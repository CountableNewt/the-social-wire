import Foundation

enum ExternalMediaURL {
    static func youtubePlayer(_ url: URL) -> URL? {
        guard url.scheme?.lowercased() == "https", url.user == nil, url.password == nil,
              url.port == nil, let host = url.host?.lowercased() else { return nil }
        let parts = url.pathComponents.filter { $0 != "/" }
        let id: String?
        if host == "youtu.be" {
            id = parts.count == 1 ? parts[0] : nil
        } else if ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com",
                   "youtube-nocookie.com", "www.youtube-nocookie.com"].contains(host) {
            if parts == ["watch"] {
                id = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "v" })?.value
            } else if parts.count == 2, ["shorts", "live", "embed"].contains(parts[0]) {
                id = parts[1]
            } else {
                id = nil
            }
        } else {
            id = nil
        }
        guard let id, id.range(of: #"^[A-Za-z0-9_-]{11}$"#, options: .regularExpression) != nil,
              var player = URLComponents(string: "https://www.youtube-nocookie.com/embed/\(id)") else { return nil }
        let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        if let time = query.first(where: { $0.name == "start" })?.value ?? query.first(where: { $0.name == "t" })?.value,
           let seconds = startSeconds(time), seconds > 0 {
            player.queryItems = [URLQueryItem(name: "start", value: String(seconds))]
        }
        return player.url
    }

    static func startSeconds(_ value: String) -> Int? {
        if let seconds = Int(value), seconds >= 0, seconds <= 31_536_000 { return seconds }
        guard value.range(of: #"^(?:[0-9]+h)?(?:[0-9]+m)?(?:[0-9]+s)?$"#, options: .regularExpression) != nil,
              !value.isEmpty else { return nil }
        var total = 0
        var digits = ""
        for character in value {
            if character.isNumber { digits.append(character); continue }
            guard let amount = Int(digits), amount <= 31_536_000 else { return nil }
            digits = ""
            let multiplier = character == "h" ? 3600 : character == "m" ? 60 : 1
            guard amount <= (31_536_000 - total) / multiplier else { return nil }
            total += amount * multiplier
        }
        return digits.isEmpty ? total : nil
    }

    static func streamplacePlaylist(_ url: URL) -> URL? {
        guard url.scheme?.lowercased() == "https", url.host?.lowercased() == "stream.place",
              url.port == nil, url.user == nil, url.password == nil else { return nil }
        let parts = url.pathComponents.filter { $0 != "/" }
        guard parts.count == 1, let actor = parts.first?.removingPercentEncoding,
              actor.range(of: #"^(did:(plc|web):[a-zA-Z0-9._:%-]+|[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+)$"#, options: .regularExpression) != nil,
              var components = URLComponents(string: "https://stream.place/xrpc/place.stream.playback.getLivePlaylist") else { return nil }
        components.queryItems = [URLQueryItem(name: "streamer", value: actor)]
        return components.url
    }
}
