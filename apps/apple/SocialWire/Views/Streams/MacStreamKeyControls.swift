#if os(macOS)
import class AppKit.NSPasteboard
#else
import UIKit
#endif
import SwiftUI

struct MacStreamKeyControls: View {
    @Environment(SocialWireAppModel.self) private var app
    @Environment(\.scenePhase) private var phase
    let viewer: String
    let canGenerate: Bool
    @State private var key: MacStreamKey?
    @State private var registered = false
    @State private var revealed = false
    @State private var publishing = false
    @State private var failure: String?
    @State private var clipboardChange: Int?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if registered, let key, app.viewerDID == viewer {
                LabeledContent("Private Stream Key") {
                    if revealed {
                        Text(key.encoderSecret())
                            .font(.system(.body, design: .monospaced))
                            .privacySensitive()
                            .accessibilityLabel("Private Stream Key Revealed")
                    } else {
                        Text("••••••••••••").accessibilityLabel("Private Stream Key Hidden")
                    }
                }
                HStack {
                    Button(revealed ? "Hide Key" : "Show Key") { revealed.toggle() }
                    Button(clipboardChange == nil ? "Copy Stream Key" : "Copied") { copy(key) }
                    Button("Clear Key") { clear() }
                }
                Text("Keep this key private. Leaving this screen clears it. Copies expire after one minute.")
                    .font(.caption).foregroundStyle(.secondary)
            } else {
                HStack {
                    Button(key == nil ? "Generate Stream Key" : "Retry Registration") { generate() }
                        .disabled(!canGenerate || publishing || app.viewerDID != viewer)
                    if publishing { ProgressView().controlSize(.small) }
                    if key != nil && !publishing { Button("Clear Key") { clear() } }
                }
            }
            if let failure { Text(failure).foregroundStyle(.red) }
            Text("Generating a key publishes its public signing key. Clearing it here leaves previously registered keys valid.")
                .font(.caption).foregroundStyle(.secondary)
        }
        .onChange(of: phase) { _, value in if value != .active { revealed = false } }
        .onChange(of: app.viewerDID) { _, _ in clear() }
        .onDisappear { clear() }
        .task(id: clipboardChange) {
            guard let change = clipboardChange else { return }
            do { try await Task.sleep(for: .seconds(60)) } catch { return }
            if clipboardChange == change { clearClipboard() }
        }
    }

    private func generate() {
        guard !publishing, app.viewerDID == viewer else { return }
        failure = nil
        do {
            if key == nil { key = try MacStreamKey(viewer: viewer) }
        } catch {
            failure = "Couldn’t generate a stream key."
            return
        }
        guard let registration = key?.registration else { return }
        let login = app.authService.loginIdentity
        publishing = true
        Task {
            guard key?.registration == registration else { return }
            guard app.authService.loginIdentity == login else { clear(); return }
            defer {
                if key?.registration == registration {
                    publishing = false
                    if app.authService.loginIdentity != login { clear() }
                }
            }
            do {
                try await registration.publish(using: app.xrpc)
                guard key?.registration == registration, app.viewerDID == viewer,
                      app.authService.loginIdentity == login else { return }
                registered = true
            } catch {
                guard key?.registration == registration else { return }
                failure = "Couldn’t confirm the public signing key. Retry to check the same registration."
            }
        }
    }

    private func copy(_ key: MacStreamKey) {
        guard app.viewerDID == viewer else { return }
        // SwiftUI's standard copy command cannot restrict Universal Clipboard or mark a secret as concealed.
#if os(macOS)
        let board = NSPasteboard.general
        board.prepareForNewContents(with: .currentHostOnly)
        guard board.setData(Data(), forType: .init("org.nspasteboard.ConcealedType")),
              board.setString(key.encoderSecret(), forType: .string) else {
            failure = "Couldn’t copy the stream key."
            return
        }
        failure = nil
        clipboardChange = board.changeCount
#else
        let board = UIPasteboard.general
        board.setItems([[UIPasteboard.typeAutomatic: key.encoderSecret()]], options: [
            .localOnly: true, .expirationDate: Date().addingTimeInterval(60)
        ])
        clipboardChange = board.changeCount
#endif
    }

    private func clearClipboard() {
#if os(macOS)
        if let clipboardChange, NSPasteboard.general.changeCount == clipboardChange {
            NSPasteboard.general.clearContents()
        }
#else
        if let clipboardChange, UIPasteboard.general.changeCount == clipboardChange {
            UIPasteboard.general.items = []
        }
#endif
        clipboardChange = nil
    }

    private func clear() {
        key = nil
        registered = false
        revealed = false
        publishing = false
        failure = nil
        clearClipboard()
    }
}
