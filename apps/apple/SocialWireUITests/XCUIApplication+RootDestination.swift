import XCTest

extension XCUIApplication {
    /// The root destination row for `title`, whichever representation the tab view resolved to.
    ///
    /// Compact iPhone scenes show a bottom tab bar, but a regular-width iPhone scene (the iPhone
    /// Duo inner display) shows a sidebar, whose rows are cells rather than tab bar buttons.
    func rootDestination(_ title: String) -> XCUIElement {
        let tab = tabBars.buttons[title].firstMatch
        return tab.exists ? tab : cells[title].firstMatch
    }

    /// The root destinations visible in the tab bar, or in the sidebar when no tab bar is shown.
    var rootDestinations: XCUIElementQuery {
        tabBars.firstMatch.exists ? tabBars.buttons : collectionViews.firstMatch.cells
    }

    /// Reveals collapsed split view columns, as on the iPhone Duo inner display where the app
    /// sidebar leaves too little width for every column of a nested three-column split view.
    /// Each "Show Sidebar" tap reveals one more leading column, so it may take two.
    func revealSplitViewSidebar(until element: XCUIElement) {
        let show = buttons.matching(NSPredicate(format: "label == %@", "Show Sidebar"))
        for _ in 0..<2 where !element.waitForExistence(timeout: 2) {
            guard let button = show.allElementsBoundByIndex.last(where: \.isHittable) else { return }
            button.tap()
        }
    }
}
