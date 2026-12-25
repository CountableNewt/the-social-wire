import SwiftUI

/// Presents the confirmations a moderation menu requests. Attach beside the menu, whose
/// contents leave the hierarchy as soon as an item is chosen.
struct SocialModerationDialogsModifier: ViewModifier {
    @Bindable var model: SocialModerationMenuModel

    @Environment(AppServices.self) private var services

    func body(content: Content) -> some View {
        content
            .confirmationDialog(
                "Block Account?",
                isPresented: Binding(get: { model.blockTarget != nil }, set: { if !$0 { model.blockTarget = nil } }),
                titleVisibility: .visible,
                presenting: model.blockTarget
            ) { target in
                Button("Block Account", role: .destructive) {
                    Task { await model.perform(.blockAccount(did: target.did), services: services) }
                }
                Button("Cancel", role: .cancel) {}
            } message: { target in
                Text("\(target.handle.map { "@\($0)" } ?? "This account") will not be able to reply to, mention, or follow you, and you will not see each other’s posts. Blocks are public and apply across Bluesky.")
            }
            .sheet(item: $model.reportSubject) { SocialReportView(subject: $0) }
            .alert(
                Text(model.failure?.title ?? "Please Try Again"),
                isPresented: Binding(get: { model.failure != nil }, set: { if !$0 { model.failure = nil } }),
                presenting: model.failure
            ) { failure in
                if failure.requiresAuthorization { SocialReauthorizeButton() }
                Button("OK", role: .cancel) {}
            } message: { failure in
                Text(failure.message)
            }
    }
}

extension View {
    func socialModerationDialogs(_ model: SocialModerationMenuModel) -> some View {
        modifier(SocialModerationDialogsModifier(model: model))
    }
}
