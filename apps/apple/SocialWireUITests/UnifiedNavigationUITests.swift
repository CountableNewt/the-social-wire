import XCTest
import UIKit

@MainActor
final class UnifiedNavigationUITests: XCTestCase {
    private func launch(compactWindow: Bool = false, additionalArguments: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing-news-shell", "--ui-testing-topics-lists", "--ui-testing-reset-tabs"] + additionalArguments
        if compactWindow { app.launchArguments.append("--ui-testing-compact-window") }
        app.launch()
        XCTAssertTrue(app.descendants(matching: .any)["news-tab-content-library"].firstMatch.waitForExistence(timeout: 8))
        return app
    }

    func testPhoneHasExactlyFiveNativeTabs() throws {
        try XCTSkipIf(UIDevice.current.userInterfaceIdiom == .pad, "Phone tab bar")
        let app = launch()
        // Compact scenes show the tab bar; the iPhone Duo inner display shows the sidebar.
        let roots = app.rootDestinations
        XCTAssertEqual(roots.count, 5)
        for title in ["Read Later", "News", "Lists", "Social", "DMs"] {
            XCTAssertTrue(roots[title].exists, title)
        }
        // Five tabs fit without overflow; Notifications, Explore, Bookmarks, and Lists live in
        // the Social top bar rather than the tab bar.
        XCTAssertFalse(roots["More"].exists)
        XCTAssertFalse(roots["Topics"].exists)
        XCTAssertFalse(roots["Notifications"].exists)
        XCTAssertFalse(roots["Browse"].exists)
    }

    func testNativeSectionsRemainReachableOnPad() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "Adaptive iPad tabs and sidebar")
        assertSections(in: launch())
    }

    func testNativeSectionsRemainReachableOnCompactPad() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "Compact iPad native tabs")
        assertSections(in: launch(compactWindow: true))
    }

    func testReadLaterAndArchiveSwitchWithHorizontalSwipes() {
        let app = launch()
        selectRoot("Read Later", in: app)
        let saved = app.descendants(matching: .any)["news-tab-content-saved"].firstMatch
        XCTAssertTrue(saved.waitForExistence(timeout: 5))
        assertSelectedFeed("Read Later", in: app)
        saved.swipeLeft()
        assertSelectedFeed("Archive", in: app)
        saved.swipeRight()
        assertSelectedFeed("Read Later", in: app)
    }

    func testNewsFeedsSwitchWithHorizontalSwipesAndRememberSelection() {
        let app = launch()
        let library = app.descendants(matching: .any)["news-tab-content-library"].firstMatch
        assertSelectedFeed("Subscribed", in: app)
        library.swipeLeft()
        assertSelectedFeed("Following", in: app)
        selectRoot("Read Later", in: app)
        selectRoot("News", in: app)
        assertSelectedFeed("Following", in: app)
        library.swipeRight()
        assertSelectedFeed("Subscribed", in: app)
    }

    func testSubscribedPublicationsRemainReachableWithoutCustomSidebar() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing-news-shell", "--ui-testing-sidebar-publications"]
        app.launch()
        let browse = app.buttons["news-browse-publications"]
        XCTAssertTrue(browse.waitForExistence(timeout: 5))
        browse.tap()
        let publication = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Subscribed Publication'" )).firstMatch
        XCTAssertTrue(publication.waitForExistence(timeout: 5))
        publication.tap()
        XCTAssertTrue(app.descendants(matching: .any)["news-tab-content-library"].firstMatch.waitForExistence(timeout: 5))
        XCTAssertTrue(browse.isHittable)
    }

    func testListFeedsSwitchWithHorizontalSwipes() {
        let app = launch(additionalArguments: ["--ui-testing-list-swipes"])
        selectRoot("Lists", in: app)
        let fixtureList = app.buttons["lists.row.at://did:plc:fixture/app.standard-reader.list/main"]
        app.revealSplitViewSidebar(until: fixtureList)
        fixtureList.tap()
        let articles = app.descendants(matching: .any)["lists.articles"].firstMatch
        XCTAssertTrue(articles.waitForExistence(timeout: 5))
        articles.swipeLeft()
        XCTAssertTrue(app.navigationBars["Second List"].waitForExistence(timeout: 5))
        articles.swipeRight()
        XCTAssertTrue(app.navigationBars["Fixture List"].waitForExistence(timeout: 5))
    }

    func testAccountLogOutIsReachableFromNativeToolbar() {
        let app = launch()
        let profile = app.buttons["Profile"].firstMatch
        XCTAssertTrue(profile.waitForExistence(timeout: 5))
        XCTAssertTrue(profile.isHittable)
        profile.tap()
        XCTAssertTrue(app.navigationBars["Profile"].waitForExistence(timeout: 5))
        let analytics = app.buttons["profile-analytics"]
        XCTAssertTrue(analytics.waitForExistence(timeout: 5))
        analytics.tap()
        XCTAssertTrue(app.navigationBars["Analytics"].waitForExistence(timeout: 5))
        app.navigationBars["Analytics"].buttons.firstMatch.tap()
        let settings = app.buttons["profile-settings"]
        XCTAssertTrue(settings.waitForExistence(timeout: 5))
        settings.tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 5))
        let delegated = app.buttons["settings-delegated-accounts"]
        for _ in 0..<8 where !delegated.isHittable { app.swipeUp() }
        XCTAssertTrue(delegated.isHittable)
        delegated.tap()
        XCTAssertTrue(app.navigationBars["Delegated Accounts"].waitForExistence(timeout: 5))
        app.navigationBars["Delegated Accounts"].buttons.firstMatch.tap()
        let account = app.buttons["Account Details"]
        // Form rows below the fold aren't in the hierarchy until scrolled into view.
        for _ in 0..<6 where !account.isHittable { app.swipeUp() }
        XCTAssertTrue(account.waitForExistence(timeout: 5))
        account.tap()
        let logout = app.buttons["account-log-out"]
        for _ in 0..<6 where !logout.isHittable { app.swipeUp() }
        XCTAssertTrue(logout.waitForExistence(timeout: 5))
        XCTAssertTrue(logout.isHittable)
    }

    private func assertSections(in app: XCUIApplication) {
        for (title, content) in [("Read Later", "saved"), ("News", "library"), ("Lists", "standardLists")] {
            selectRoot(title, in: app)
            XCTAssertTrue(app.descendants(matching: .any)["news-tab-content-\(content)"].waitForExistence(timeout: 5), title)
        }
        XCTAssertFalse(app.buttons["news-customize-sections"].exists)
        XCTAssertFalse(app.buttons["news-social-timeline"].exists)
    }

    private func assertSelectedFeed(_ title: String, in app: XCUIApplication) {
        let picker = app.buttons["news-feed-picker"].firstMatch
        let selected = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == true AND label == %@", title), object: picker)
        XCTAssertEqual(XCTWaiter.wait(for: [selected], timeout: 5), .completed)
    }

    private func selectRoot(_ title: String, in app: XCUIApplication) {
        let tab = app.rootDestination(title)
        if tab.exists && tab.isHittable { tab.tap(); return }
        let matches = app.buttons.matching(identifier: title).allElementsBoundByIndex
        if let visible = matches.first(where: { $0.isHittable }) {
            visible.tap()
            return
        }
        let toggles = ["ToggleSidebar", "ToggleSideBar", "Toggle sidebar", "Show Sidebar"]
        if let toggle = toggles.map({ app.buttons[$0].firstMatch }).first(where: { $0.exists && $0.isHittable }) { toggle.tap() }
        let button = app.buttons[title].firstMatch
        XCTAssertTrue(button.waitForExistence(timeout: 5))
        XCTAssertTrue(button.isHittable)
        button.tap()
    }
}
