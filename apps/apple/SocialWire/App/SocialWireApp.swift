import Navigation
import SwiftUI
import SwiftData

@main
struct SocialWireApp: App {
    @State private var appModel = SocialWireAppModel()

    private static let readerModelContainer: ModelContainer = {
        do {
            return try ReaderSwiftDataStack.makeReaderContainer()
        } catch {
            fatalError("Reader SwiftData container failed: \(error)")
        }
    }()

    init() {
#if canImport(UIKit)
        RoundedNavigationTitleAppearance.apply()
#endif
    }

    var body: some Scene {
#if os(macOS)
        WindowGroup {
            mainContent
        }
        .commands {
            SocialWireMacCommands(appModel: appModel)
        }

        WindowGroup("Publishing", for: MacPublishingTool.self) { $tool in
            if let tool, tool.isAvailable, appModel.loginMigration.status == .ready, let social = appModel.currentSocialEnvironment() {
                tool.workspace(for: social.viewerDID)
                    .navigationTitle(tool.rawValue)
                    .environment(appModel)
                    .socialEnvironment(social)
                    .id(ObjectIdentifier(social))
                    .frame(minWidth: 680, minHeight: 480)
                    .appAppearance()
            } else {
                SignInRequiredView()
            }
        }
        .defaultSize(width: 960, height: 680)
        .restorationBehavior(.disabled)

        WindowGroup("Social", id: DetachedRouteView.windowID, for: Route.self) { $route in
            if let route, appModel.loginMigration.status == .ready, let social = appModel.currentSocialEnvironment() {
                DetachedRouteView(route: route)
                    .environment(appModel)
                    .socialEnvironment(social)
                    .id(ObjectIdentifier(social))
                    .frame(minWidth: 440, minHeight: 380)
                    .appAppearance()
            } else {
                SignInRequiredView()
            }
        }
        .restorationBehavior(.disabled)

        WindowGroup("RSS Story", id: "rss-story", for: String.self) { $entryID in
            DetachedArticleWindow(entryID: entryID)
                .environment(appModel)
                .modelContainer(Self.readerModelContainer)
                .appAppearance()
                .frame(minWidth: 620, minHeight: 520)
        }

        WindowGroup("Live Stream", id: "stream-player", for: String.self) { $did in
            MacStreamMiniPlayer(did: did)
        }
        .windowLevel(.floating)
        .defaultSize(width: 480, height: 270)
        .restorationBehavior(.disabled)
        .commandsRemoved()

        Window("Feedback", id: "feedback") {
            NavigationStack {
                UserInputFeedbackView()
            }
            .environment(appModel)
            .modelContainer(Self.readerModelContainer)
            .appAppearance()
            .frame(minWidth: 520, minHeight: 560)
        }

        Settings {
            NavigationStack {
                SettingsView(showsDoneButton: false)
                    .environment(appModel.currentSocialEnvironment())
            }
            .environment(appModel)
            .modelContainer(Self.readerModelContainer)
            .appAppearance()
            .frame(minWidth: 520, minHeight: 420)
        }
#else
        WindowGroup {
            mainContent
        }
        .commands {
            SocialWireMacCommands(appModel: appModel)
        }
#endif
    }

    private var mainContent: some View {
        RootView()
            .environment(appModel)
            .modelContainer(Self.readerModelContainer)
            .appAppearance()
    }
}
