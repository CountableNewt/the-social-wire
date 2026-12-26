import Foundation
import Testing
@testable import SocialWire

@Suite("Article label moderation")
struct ArticleModerationTests {
    @Test("Sexual content warns by default while AI and unknown labels show")
    func defaults() {
        #expect(ArticleLabelVisibility.decision(labels: ["sexual"], preferences: nil) == .warn)
        #expect(ArticleLabelVisibility.decision(labels: ["ai-generated"], preferences: nil) == .show)
        #expect(ArticleLabelVisibility.decision(labels: ["unknown"], preferences: ["unknown": "hide"]) == .show)
    }

    @Test("Hide takes precedence over Warn and Show")
    func precedence() {
        #expect(ArticleLabelVisibility.decision(labels: ["sexual", "ai-generated"], preferences: ["sexual": "show", "ai-generated": "hide"]) == .hide)
        #expect(ArticleLabelVisibility.decision(labels: ["sexual"], preferences: ["sexual": "show"]) == .show)
        #expect(ArticleLabelVisibility.decision(labels: ["sexual"], preferences: ["sexual": "invalid"]) == .warn)
    }

    @Test("Reader models retain labels through cache serialization")
    func coding() throws {
        let row = EntryListItem(entryId: "at://did:plc:author/site.standard.document/test", title: "Article", summary: nil,
                                publishedAt: "2026-12-04T12:00:00Z", thumbnailUrl: nil, thumbnailFallbackUrl: nil,
                                contentLabels: ["sexual"])
        #expect(try JSONDecoder().decode(EntryListItem.self, from: JSONEncoder().encode(row)).contentLabels == ["sexual"])
        let detail = try JSONDecoder().decode(EntryDetail.self, from: Data(#"{"entryId":"a","title":"Article","publishedAt":"now","contentHtml":"<p>Article</p>","contentLabels":["ai-generated"]}"#.utf8))
        #expect(detail.contentLabels == ["ai-generated"])
    }

    @Test("Shared account preferences retain article settings")
    func preferenceCoding() throws {
        let data = Data(#"{"$type":"app.thesocialwire.preferences","createdAt":"now","updatedAt":"now","articleLabelPreferences":{"sexual":"hide","ai-generated":"warn"}}"#.utf8)
        let record = try JSONDecoder().decode(PreferencesRecord.self, from: data)
        #expect(record.articleLabelPreferences?["sexual"] == "hide")
        #expect(try JSONDecoder().decode(PreferencesRecord.self, from: JSONEncoder().encode(record)) == record)
    }
    @Test("Native appearance and web appearance survive shared preference serialization")
    func appearanceCoding() throws {
        let data = Data(#"{"$type":"app.thesocialwire.preferences","createdAt":"now","updatedAt":"now","appleAppearance":{"theme":"dark","font":"mono","accentColor":"teal","boldText":true},"webAppearance":{"theme":"light","fontFamily":"system"}}"#.utf8)
        let record = try JSONDecoder().decode(PreferencesRecord.self, from: data)
        let appearance = AppleAppearancePreferences(values: try #require(record.appleAppearance))
        #expect(appearance.theme == "dark")
        #expect(appearance.font == "mono")
        #expect(appearance.accentColor == "teal")
        #expect(appearance.boldText)
        #expect(try JSONDecoder().decode(PreferencesRecord.self, from: JSONEncoder().encode(record)) == record)
    }

    @Test("Applying account appearance replaces the local presentation cache")
    func appearanceCache() throws {
        let suite = "appearance-tests-" + UUID().uuidString
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        defaults.set("light", forKey: "the-social-wire.theme.v1")
        let remote = AppleAppearancePreferences(values: ["theme": .string("dark"), "font": .string("serif"), "accentColor": .string("green"), "boldText": .bool(true)])
        remote.apply(defaults: defaults)
        #expect(AppleAppearancePreferences.local(defaults: defaults) == remote)
    }

}
