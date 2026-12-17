import SwiftData
import SwiftUI

struct RootView: View {
    @Environment(\.themeCanvasColor) private var canvas
    @Environment(SocialWireAppModel.self) private var appModel
    @Environment(\.modelContext) private var modelContext
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        Group {
#if DEBUG
            if isLoginUITest {
                LoginView()
            } else if isNewsShellUITest {
                NewsShellUITestHarness()
            } else if !appModel.hasCompletedSessionRestore {
                launchProgress
            } else if appModel.isSignedIn {
                signedInContent
            } else {
                LoginView()
            }
#else
            if !appModel.hasCompletedSessionRestore {
                launchProgress
            } else if appModel.isSignedIn {
                signedInContent
            } else {
                LoginView()
            }
#endif
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(canvas ?? Color(.systemBackground))
        .task {
#if DEBUG
            guard !isNewsShellUITest, !isLoginUITest else { return }
#endif
            appModel.configureReaderPersistence(modelContext: modelContext)
            await appModel.restoreSession()
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background {
                // Background refresh only runs while the app is open.
                appModel.stopProactiveFeedRefreshLoop()
                return
            }
            guard phase == .active, appModel.isSignedIn, appModel.loginMigration.status == .ready else { return }
            Task {
                await appModel.syncCrossClientReadState()
                appModel.resumeProactiveFeedRefreshLoop()
            }
        }
        .alert("Something went wrong", isPresented: Binding(
            get: { appModel.errorMessage != nil },
            set: { if !$0 { appModel.errorMessage = nil } }
        )) {
            Button("OK", role: .cancel) { appModel.errorMessage = nil }
        } message: {
            Text(appModel.errorMessage ?? "Unknown error")
        }
    }

    private var signedInContent: some View {
        ZStack {
            switch appModel.loginMigration.status {
            case .checking:
                launchProgress
            case .unavailable(let message):
                ContentUnavailableView {
                    Label("Couldn’t Open Your Workspace", systemImage: "exclamationmark.circle")
                } description: {
                    Text(message)
                } actions: {
                    Button("Retry") { Task { await appModel.prepareSignedInSession() } }
                        .buttonStyle(.borderedProminent)
                    Button("Sign Out") { appModel.signOut() }
                }
            case .migration(let progress):
                PersonalSpaceMigrationView(progress: progress)
            case .ready:
                NewsShellView()
            }
        }
        .task(id: appModel.migrationSessionID) { await appModel.prepareSignedInSession() }
    }

    private var launchProgress: some View {
        ProgressView()
            .accessibilityLabel("Loading")
            .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

#if DEBUG
    private var isNewsShellUITest: Bool {
        ProcessInfo.processInfo.arguments.contains("--ui-testing-news-shell")
    }

    private var isLoginUITest: Bool {
        ProcessInfo.processInfo.arguments.contains("--ui-testing-login")
    }
#endif
}
