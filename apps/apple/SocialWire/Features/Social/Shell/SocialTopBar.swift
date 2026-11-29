import SwiftUI

/// Social's secondary destinations live in the navigation bar so the tab bar stays at five
/// tabs. The current section is the screen's title, so only the others are offered.
struct SocialTopBar: ToolbarContent {
    @Binding var selection: SocialSection
    @Binding var isProfilePresented: Bool
    let unreadNotifications: Int

    var body: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            Button {
                isProfilePresented = true
            } label: {
                ViewerProfileAvatar(size: 30)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Profile")
        }
        ToolbarItemGroup(placement: .topBarTrailing) {
            ForEach(SocialSection.allCases.filter { $0 != selection }) { section in
                Button {
                    selection = section
                } label: {
                    Label(section.title, systemImage: section.systemImage)
                }
                .badge(section == .notifications ? unreadNotifications : 0)
                .accessibilityIdentifier("social.section.\(section.rawValue)")
            }
        }
    }
}
