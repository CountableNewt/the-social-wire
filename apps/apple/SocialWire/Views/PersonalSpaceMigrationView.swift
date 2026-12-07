import SwiftUI

struct PersonalSpaceMigrationView: View {
    @Environment(SocialWireAppModel.self) private var appModel

    var body: some View {
        VStack(spacing: 16) {
            switch appModel.loginMigration.status {
            case .checking, .ready:
                ProgressView("Checking Your Account")
            case .migrating(let detail):
                Text("Moving Your Data to Spaces").font(.title2.bold())
                ProgressView(detail)
            case .failed(let message):
                Text("Migration Paused").font(.title2.bold())
                Text(message).multilineTextAlignment(.center)
                recoveryActions
            case .reconnectScheduling:
                Text("Reconnect Scheduling").font(.title2.bold())
                Text("Connect scheduling so your posts and articles can be moved to your Space.")
                    .multilineTextAlignment(.center)
                if let did = appModel.viewerDID, let url = ScheduledContentPrivacy.connectionURL(for: did) {
                    Link("Connect Scheduling", destination: url)
                }
                recoveryActions
            }
        }
        .padding()
    }

    private var recoveryActions: some View {
        VStack {
            Button("Retry Migration") { Task { await appModel.prepareSignedInSession() } }
                .buttonStyle(.borderedProminent)
            Button("Sign Out") { appModel.signOut() }
        }
    }
}
