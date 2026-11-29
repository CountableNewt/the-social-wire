import Navigation
import SwiftUI

/// What a tab shows before its feature screen exists, or before it has anything to show.
struct TabEmptyStateSection: View {
    let tab: AppTab

    var body: some View {
        Section {
            ContentUnavailableView {
                Label(tab.emptyStateTitle, systemImage: tab.systemImage)
            } description: {
                Text(tab.emptyStateDescription)
            }
        }
    }
}
