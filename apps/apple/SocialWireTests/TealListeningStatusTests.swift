import Foundation
import Testing
@testable import SocialWire

struct TealListeningStatusTests {
    private let collection = "fm.teal.actor.status"
    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    @Test("Status accepts seconds and milliseconds, nested items, and safe track links")
    func activeStatus() throws {
        let value: JSONValue = .object([
            "$type": .string(collection), "time": .number(now.timeIntervalSince1970 * 1000),
            "item": .object([
                "trackName": .string(" Song "), "artists": .array([.object(["artistName": .string("Artist")])]),
                "originUri": .string("https://music.example/song")
            ])
        ])
        let status = try #require(TealListeningStatus.parse(value, collection: collection, now: now))
        #expect(status.trackName == "Song")
        #expect(status.artists == ["Artist"])
        #expect(status.startedAt == now)
        #expect(status.expiresAt == now.addingTimeInterval(600))
        #expect(status.url?.host == "music.example")
    }

    @Test("Expired or mismatched records are hidden and unsafe links are discarded")
    func invalidStatus() throws {
        var fields: [String: JSONValue] = [
            "$type": .string(collection), "time": .number(now.timeIntervalSince1970),
            "trackName": .string("Song"), "originUri": .string("javascript:alert(1)")
        ]
        #expect(try #require(TealListeningStatus.parse(.object(fields), collection: collection, now: now)).url == nil)
        #expect(TealListeningStatus.parse(.object(fields), collection: "fm.teal.alpha.actor.status", now: now) == nil)
        fields["expiry"] = .number(now.timeIntervalSince1970 - 1)
        #expect(TealListeningStatus.parse(.object(fields), collection: collection, now: now) == nil)
        fields["expiry"] = .number(now.timeIntervalSince1970 + 100)
        fields["trackName"] = .string("  ")
        #expect(TealListeningStatus.parse(.object(fields), collection: collection, now: now) == nil)
    }
}
