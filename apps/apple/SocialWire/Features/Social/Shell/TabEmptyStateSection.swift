import Navigation
import SwiftUI

/// What a tab shows before its feature screen exists, or before it has anything to show.
struct TabEmptyStateSection: View {
    @Environment(\.socialTerms) private var terms
    let tab: AppTab

    var body: some View {
        Section {
            ContentUnavailableView {
                Label(tab.emptyStateTitle(terms: terms), systemImage: tab.systemImage)
            } description: {
                Text(tab.emptyStateDescription(terms: terms))
            }
        }
    }
}
