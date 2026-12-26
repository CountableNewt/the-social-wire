import SwiftUI

struct ProfileTealListeningChip: View {
    let did: String
    @State private var status: TealListeningStatus?

    var body: some View {
        Group {
            if let status {
                TimelineView(.explicit([status.expiresAt])) { context in
                    if status.expiresAt > context.date {
                        Group {
                            if let url = status.url {
                                Link(destination: url) { chip(status) }
                            } else {
                                chip(status)
                            }
                        }
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(status.artists.isEmpty
                            ? Text("Listening to \(status.trackName) on teal.fm")
                            : Text("Listening to \(status.trackName) by \(status.artists.formatted(.list(type: .and))) on teal.fm"))
                        .help(status.releaseName ?? status.trackName)
                    }
                }
            }
        }
        .task(id: did) {
            status = nil
            status = await TealListeningStatusLoader.load(did: did)
        }
    }

    private func chip(_ status: TealListeningStatus) -> some View {
        Label {
            VStack(alignment: .leading, spacing: 2) {
                Text(status.trackName).fontWeight(.medium)
                if !status.artists.isEmpty {
                    Text(status.artists.formatted(.list(type: .and))).foregroundStyle(.secondary)
                }
                Text(verbatim: "teal.fm").foregroundStyle(.teal)
            }
        } icon: {
            Image(systemName: "music.note").foregroundStyle(.teal)
        }
        .font(.caption)
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .background(.teal.opacity(0.1), in: .capsule)
    }
}
