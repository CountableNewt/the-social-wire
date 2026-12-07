import SwiftData
import SwiftUI

struct RootView: View {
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
                sessionRestoreProgress
            } else if appModel.isSignedIn {
                signedInContent
            } else {
                LoginView()
            }
#else
            if !appModel.hasCompletedSessionRestore {
                sessionRestoreProgress
            } else if appModel.isSignedIn {
                signedInContent
            } else {
                LoginView()
            }
#endif
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(.systemBackground))
        .task {
#if DEBUG
            guard !isNewsShellUITest, !isLoginUITest else { return }
#endif
            appModel.configureReaderPersistence(modelContext: modelContext)
            await appModel.restoreSession()
        }
        .onChange(of: scenePhase) { _, phase in
            guard phase == .active, appModel.isSignedIn, appModel.loginMigration.status == .ready else { return }
            Task {
                await appModel.syncCrossClientReadState()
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
        Group {
            if appModel.loginMigration.status == .ready { NewsShellView() }
            else { PersonalSpaceMigrationView() }
        }
        .task(id: appModel.migrationSessionID) { await appModel.prepareSignedInSession() }
    }

    private var sessionRestoreProgress: some View {
        ProgressView("Restoring Session")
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
