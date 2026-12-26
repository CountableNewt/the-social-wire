import Testing
@testable import SocialWire

struct MacAppViewTests {
    @Test func proxyValidation() {
        for input in ["API.Blacksky.community", "https://api.blacksky.community/", "did:web:api.blacksky.community"] {
            #expect(MacAppViewPicker.proxy(input) == ContentProviderPreferences.blackskyProxy)
        }
        for input in ["http://example.org", "https://user@example.org", "example.org/test", "a.example#other", "did:plc:bad", "example.org\r\nextra: header"] {
            #expect(MacAppViewPicker.proxy(input) == nil)
        }
    }
}
