import Foundation
import Testing
@testable import SocialWire

@Suite("Native Tab Layout")
struct NativeTabLayoutTests {
    @Test("Ordering and visibility survive persistence")
    func persistence() {
        var layout = NativeTabLayout(order: [.podcasts, .social, .feeds])
        layout.setVisible(false, section: .messages, available: NewsRootSection.allCases)
        let restored = NativeTabLayout(data: layout.data)
        #expect(restored == layout)
        #expect(Array(restored.order.prefix(3)) == [.podcasts, .social, .feeds])
        #expect(!restored.visibleSections(available: NewsRootSection.allCases).contains(.messages))
    }

    @Test("Unknown tabs are ignored and newly available tabs are appended")
    func forwardCompatibility() {
        let data = Data(#"{"order":["social","retired","social"],"hidden":["messages","retired"]}"#.utf8)
        let layout = NativeTabLayout(data: data)
        #expect(layout.order.first == .social)
        #expect(Set(layout.order).count == NewsRootSection.allCases.count)
        #expect(layout.order.count == NewsRootSection.allCases.count)
        #expect(layout.hidden == [.messages])
    }

    @Test("Unavailable feature preferences survive and remain hidden when enabled")
    func featureAvailability() {
        var layout = NativeTabLayout(order: [.podcasts, .feeds])
        layout.setVisible(false, section: .podcasts, available: NewsRootSection.allCases)
        let withoutPodcasts = NewsRootSection.allCases.filter { $0 != .podcasts }
        #expect(!layout.visibleSections(available: withoutPodcasts).contains(.podcasts))
        #expect(!NativeTabLayout(data: layout.data).visibleSections(available: NewsRootSection.allCases).contains(.podcasts))
    }

    @Test("The last available tab cannot be hidden")
    func lastVisibleTab() {
        let available: [NewsRootSection] = [.feeds, .social]
        var layout = NativeTabLayout()
        layout.setVisible(false, section: .feeds, available: available)
        layout.setVisible(false, section: .social, available: available)
        #expect(layout.visibleSections(available: available) == [.social])
        layout.setVisible(true, section: .feeds, available: available)
        #expect(layout.visibleSections(available: available) == [.feeds, .social])
    }

    @Test("Malformed or fully hidden stored layouts always have a usable fallback")
    func damagedStorage() {
        #expect(NativeTabLayout(data: Data("invalid".utf8)) == NativeTabLayout())
        let allHidden = NativeTabLayout(hidden: Set(NewsRootSection.allCases))
        #expect(allHidden.visibleSections(available: [.feeds, .social]) == [.feeds])
        #expect(allHidden.visibleSections(available: []) == [])
    }
}
