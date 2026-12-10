import SwiftUI

struct SocialWireMacCommands: Commands {
#if os(macOS)
    @Environment(\.openWindow) private var openWindow
#endif
    let appModel: SocialWireAppModel

    var body: some Commands {
        CommandGroup(after: .newItem) {
#if os(iOS)
            Button("New Post") {
                appModel.isGlobalPostComposerPresented = true
            }
            .keyboardShortcut("n", modifiers: .command)
            .disabled(!appModel.isSignedIn)
#endif
#if os(macOS)
            Button("Open RSS Story in New Window") {
                if let entryID = appModel.selectedEntry?.entryId,
                   EntryOpenTargetResolver.isRSSEntry(entryID) {
                    openWindow(value: entryID)
                }
            }
            .keyboardShortcut("n", modifiers: [.command, .shift])
            .disabled(
                appModel.selectedEntry.map {
                    !EntryOpenTargetResolver.isRSSEntry($0.entryId)
                } ?? true
            )
#endif
        }

        CommandMenu("Go") {
            Button("Read Later") {
                appModel.requestKeyboardSection(.readLater)
            }
            .keyboardShortcut("1", modifiers: .command)
            .disabled(!appModel.isSignedIn)

            Button("News") {
                appModel.requestKeyboardSection(.feeds)
            }
            .keyboardShortcut("2", modifiers: .command)
            .disabled(!appModel.isSignedIn)

            Button("Lists") {
                appModel.requestKeyboardSection(.lists)
            }
            .keyboardShortcut("3", modifiers: .command)
            .disabled(!appModel.isSignedIn)

#if os(iOS)
            Divider()

            Button("Social") {
                appModel.requestKeyboardSection(.social)
            }
            .keyboardShortcut("4", modifiers: .command)
            .disabled(!appModel.isSignedIn)

            Button("Messages") {
                appModel.requestKeyboardSection(.messages)
            }
            .keyboardShortcut("5", modifiers: .command)
            .disabled(!appModel.isSignedIn)
#endif
        }

        CommandMenu("Reader") {
            Button("Next Article") {
                Task { await appModel.selectAdjacentEntry(offset: 1) }
            }
            .keyboardShortcut(.downArrow, modifiers: .command)
            .disabled(!appModel.isSignedIn || appModel.entries.isEmpty)

            Button("Previous Article") {
                Task { await appModel.selectAdjacentEntry(offset: -1) }
            }
            .keyboardShortcut(.upArrow, modifiers: .command)
            .disabled(!appModel.isSignedIn || appModel.entries.isEmpty)

            Divider()

            Button("Toggle Read / Unread") {
                Task { await appModel.toggleSelectedEntryReadState() }
            }
            .keyboardShortcut("m", modifiers: .command)
            .disabled(!appModel.isSignedIn || appModel.selectedEntry == nil)

            Button(appModel.readerFilter == .unread ? "Show All Articles" : "Filter Unread Articles") {
                Task { await appModel.toggleReaderUnreadFilter() }
            }
            .keyboardShortcut("u", modifiers: .command)
            .disabled(!appModel.isSignedIn)

            Divider()

            Button("Refresh Feed") {
                Task { await appModel.refreshActiveKeyboardFeed() }
            }
            .keyboardShortcut("r", modifiers: .command)
            .disabled(!appModel.isSignedIn)
        }

#if os(macOS)
        CommandGroup(replacing: .help) {
            Button("The Social Wire Help") {
                guard let url = URL(string: "https://thesocialwire.app") else { return }
                PlatformURLOpener.open(url)
            }
            Button("Send Feedback…") {
                openWindow(id: "feedback")
            }
        }
#endif
    }
}
