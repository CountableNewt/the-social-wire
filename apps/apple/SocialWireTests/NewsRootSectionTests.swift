import Testing
@testable import SocialWire

@Suite("Native Section Navigation")
struct NewsRootSectionTests {
    @Test("The native tab bar and sidebar share five ordered destinations")
    func sections() {
        #expect(NewsRootSection.allCases == [.readLater, .feeds, .lists, .social, .messages])
        #expect(NewsRootSection(rawValue: "topics") == nil)
        #expect(NewsRootSection(rawValue: "social") == .social)
        #expect(NewsRootSection.allCases.filter(\.isReaderSection) == [.readLater, .feeds, .lists])
        #expect(NewsRootSection(rawValue: "media") == nil)
    }
}
