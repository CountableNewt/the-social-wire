import SwiftUI

struct MacAppViewPicker: View {
    @Environment(SocialWireAppModel.self) private var app
    @State private var custom = ""
    @State private var editing = false

    var body: some View {
        let selected = app.socialProxy
        Picker("Social AppView", selection: Binding(get: { selected }, set: { value in
            if value.isEmpty {
                custom = ""
                editing = true
            } else {
                app.selectSocialProxy(value)
            }
        })) {
            Text("Bluesky").tag(ContentProviderPreferences.blueskyProxy)
            Text("Blacksky").tag(ContentProviderPreferences.blackskyProxy)
            if selected != ContentProviderPreferences.blueskyProxy && selected != ContentProviderPreferences.blackskyProxy {
                Text(selected.components(separatedBy: "#")[0]).tag(selected)
            }
            Text("Custom…").tag("")
        }
        .sheet(isPresented: $editing) {
            VStack(alignment: .leading, spacing: 16) {
                Text("Custom Social AppView").font(.headline)
                Text("Your PDS will send social requests and your account identity to this provider.")
                TextField("AppView Domain or DID", text: $custom)
                HStack {
                    Spacer()
                    Button("Cancel", role: .cancel) { editing = false }
                    Button("Use AppView") {
                        guard let value = Self.proxy(custom) else { return }
                        app.selectSocialProxy(value)
                        editing = false
                    }
                    .disabled(Self.proxy(custom) == nil)
                    .keyboardShortcut(.defaultAction)
                }
            }
            .padding(24)
#if os(macOS)
            .frame(width: 420)
#endif
            .presentationDetents([.medium])
        }
    }

    nonisolated static func proxy(_ input: String) -> String? {
        var value = input.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if value.range(of: "^did:plc:[a-z2-7]{24}$", options: .regularExpression) != nil {
            return value + "#bsky_appview"
        }
        if value.hasPrefix("did:web:") { value.removeFirst(8) }
        if value.hasPrefix("https://") { value.removeFirst(8) }
        if value.hasSuffix("/") { value.removeLast() }
        guard value.count <= 253,
              value.range(of: #"^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$"#,
                          options: .regularExpression) != nil else { return nil }
        return "did:web:" + value + "#bsky_appview"
    }
}
