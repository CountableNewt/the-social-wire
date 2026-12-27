import XCTest

@MainActor
final class MacNewsShellSmokeUITests: XCTestCase {
    func testAdaptiveDestinationsAndFeedbackCommand() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing-news-shell", "--ui-testing-shell-routing", "--ui-testing-topics-lists", "--ui-testing-reset-tabs"]
        app.launchArguments += ["-ApplePersistenceIgnoreState", "YES"]
        app.launch()

        XCTAssertTrue(content(for: "library", in: app).waitForExistence(timeout: 5))
        for (title, destination) in [("Read Later", "saved"), ("News", "library"), ("Lists", "standardLists")] {
            selectRoot(title, in: app)
            let target = destination == "standardLists" ? app.descendants(matching: .any)["lists.navigation"].firstMatch : content(for: destination, in: app)
            XCTAssertTrue(target.waitForExistence(timeout: 5), title)
        }
        XCTAssertFalse(app.buttons["news-customize-sections"].exists)
        for title in ["Social", "DMs", "Streams", "Podcasts"] {
            XCTAssertTrue(app.staticTexts[title].firstMatch.isHittable, title)
        }
        selectRoot("Read Later", in: app)

        for label in ["Archive", "Read Later"] {
            let picker = app.menuButtons["news-feed-picker"].firstMatch
            XCTAssertTrue(picker.waitForExistence(timeout: 3))
            picker.click()
            let destination = picker.menuItems[label].firstMatch
            XCTAssertTrue(destination.waitForExistence(timeout: 3), "Missing \(label) destination")
            destination.click()
            XCTAssertTrue(content(for: "saved", in: app).waitForExistence(timeout: 3))
        }

        selectRoot("News", in: app)
        app.buttons["fixture-select-publication"].click()
        XCTAssertTrue(content(for: "library", in: app).waitForExistence(timeout: 3))
        let headline = app.descendants(matching: .any).matching(
            NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", "A Short Headline", "A Short Headline")
        ).firstMatch
        XCTAssertTrue(headline.waitForExistence(timeout: 3))
        XCTAssertTrue(app.menuButtons["Add"].waitForExistence(timeout: 3))

        let helpMenu = app.menuBars.menuBarItems["Help"]
        XCTAssertTrue(helpMenu.waitForExistence(timeout: 2))
        helpMenu.click()
        let feedback = app.menuItems["Send Feedback…"]
        XCTAssertTrue(feedback.waitForExistence(timeout: 2))
        feedback.click()
        XCTAssertTrue(app.staticTexts["Send Feedback"].waitForExistence(timeout: 3))
        app.typeKey("w", modifierFlags: .command)
    }

    func testReadAgeMenuStreamsCountsAndCapsAtOneWeek() {
        let app = XCUIApplication()
        app.launchArguments = [
            "--ui-testing-news-shell", "--ui-testing-read-age", "--ui-testing-read-age-stream",
        ]
        app.launchArguments += ["-ApplePersistenceIgnoreState", "YES"]
        app.launch()
        if !app.windows.firstMatch.waitForExistence(timeout: 2) { app.typeKey("n", modifierFlags: .command) }
        let markRead = app.descendants(matching: .any)["feed-mark-all-read"].firstMatch
        XCTAssertTrue(markRead.waitForExistence(timeout: 5))
        markRead.coordinate(withNormalizedOffset: CGVector(dx: 0.96, dy: 0.5)).click()
        let firstDay = markRead.menuItems["1 Day (6+)"].firstMatch
        XCTAssertTrue(firstDay.waitForExistence(timeout: 2))
        XCTAssertFalse(firstDay.isEnabled)
        // macOS snapshots a menu when it opens. Reopen once the stream has finished.
        app.typeKey(.escape, modifierFlags: [])
        XCTAssertTrue(app.staticTexts["Counts Loaded"].waitForExistence(timeout: 10))
        markRead.coordinate(withNormalizedOffset: CGVector(dx: 0.96, dy: 0.5)).click()
        let week = markRead.menuItems["1 Week (1)"].firstMatch
        XCTAssertTrue(week.waitForExistence(timeout: 10))
        XCTAssertTrue(week.isEnabled)
        XCTAssertFalse(markRead.menuItems["8 Days (1)"].exists)
        week.click()
        XCTAssertTrue(app.staticTexts["Mark Older Stories As Read?"].waitForExistence(timeout: 3))
        app.buttons["Cancel"].click()
    }

    private func selectRoot(_ title: String, in app: XCUIApplication) {
        let row = app.staticTexts[title].firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 5), "Missing native \(title) destination")
        row.click()
    }

    private func content(for tab: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any)["news-tab-content-\(tab)"]
    }
}
