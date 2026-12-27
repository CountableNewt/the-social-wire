import SwiftUI

struct ProfileSettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var presentedSheet: ProfileSettingsSheet?

    var body: some View {
        NavigationStack {
            List {
                ContentSafetySettingsSection(
                    showModeration: { presentedSheet = .moderation },
                    showTrustedVerifiers: { presentedSheet = .trustedVerifiers }
                )
                VideoPlaybackSettingsSection()
                AccessibilitySettingsSection()
            }
#if os(macOS)
            .frame(minWidth: 480, minHeight: 440)
#endif
            .roundedNavigationTitle("Settings")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
            .sheet(item: $presentedSheet) { sheet in
                switch sheet {
                case .moderation:
                    ModerationSettingsView()
                case .trustedVerifiers:
                    TrustedVerifiersSettingsView()
                }
            }
        }
    }
}
