import SwiftUI
import Testing
@testable import SocialWire

@Suite("Publication card colors")
struct PublicationCardColorsTests {
    @Test("Rejects malformed backgrounds")
    func invalidBackground() {
        #expect(PublicationCardColors(background: "#fff", foreground: "#000000") == nil)
        #expect(PublicationCardColors(background: "red", foreground: nil) == nil)
    }

    @Test("Uses readable text when the publisher foreground lacks contrast")
    func contrastFallback() throws {
        let dark = try #require(PublicationCardColors(background: "#111111", foreground: "#222222"))
        #expect(dark.foreground == Color.white)
        let light = try #require(PublicationCardColors(background: "#ffffff", foreground: "#eeeeee"))
        #expect(light.foreground == Color(red: 17.0 / 255, green: 24.0 / 255, blue: 39.0 / 255))
        let preferred = try #require(PublicationCardColors(background: "#ffffff", foreground: "#123456"))
        #expect(preferred.foreground == Color(red: 18.0 / 255, green: 52.0 / 255, blue: 86.0 / 255))
    }
}
