import Testing
@testable import SocialWire

@Suite("Web sidebar tool parity")
struct NewsSidebarToolTests {
    @Test("Retained native tools preserve their names and order")
    func webToolOrder() {
        #expect(NewsSidebarTool.allCases.map(\.title) == [
            "Articles", "Live Post", "Livestream", "Delegated Accounts", "Content Calendar", "Analytics"
        ])
        #expect(Set(NewsSidebarTool.allCases.map(\.id)).count == 6)
    }

#if os(macOS) || DEBUG || SOCIALWIRE_TESTING_API
    @Test("Development publishing and podcasts are available")
    @MainActor func macTools() {
        #expect(SchedulingModel.isEnabled)
        #expect(LivePostModel.isEnabled)
        #expect(SocialWireAPIEnvironment.podcastsEnabled)
    }
#else
    @Test("Unreleased tools are hidden from the native sidebar")
    func unreleasedToolsHidden() {
        #expect(!SocialWireAPIEnvironment.toolsFeaturesReleased)
        #expect(NewsSidebarTool.availableTools.isEmpty)
    }

#endif

    @Test("Delegated Accounts requires both its feature flag and the tools release gate", arguments: [false, true])
    func brandAccountsRequiresBothGates(brandAccountsEnabled: Bool) {
        #expect(NewsSidebarTool.availableTools(
            toolsFeaturesReleased: false,
            brandAccountsEnabled: brandAccountsEnabled
        ).isEmpty)
        let released = NewsSidebarTool.availableTools(
            toolsFeaturesReleased: true,
            brandAccountsEnabled: brandAccountsEnabled
        )
        #expect(released.contains(.brandAccounts) == brandAccountsEnabled)
        #expect(released.filter { $0 != .brandAccounts } == [
            .articles, .livePost, .livestream, .contentCalendar, .analytics
        ])
    }

    @Test("Delegated Accounts is available to the native social client")
    func brandAccountsAvailable() {
        #expect(SocialWireAPIEnvironment.brandAccountsEnabled)
    }
}
