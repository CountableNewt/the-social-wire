import SwiftUI

struct PodcastLibraryStatusView: View {
    let library: PodcastLibraryModel
    let onAdd: () -> Void
    @Environment(SocialWireAppModel.self) private var appModel
    @State private var isAuthorizing = false

    var body: some View {
        if !library.hasLoaded {
            ProgressView("Loading Podcasts")
                .frame(maxWidth: .infinity)
                .padding(.vertical, 24)
        } else if library.requiresAuthorization {
            ContentUnavailableView {
                Label("Podcast Permissions Needed", systemImage: "person.crop.circle.badge.exclamationmark")
            } description: {
                Text("Sign in again to allow access to your podcast library. Your subscriptions will be kept.")
            } actions: {
                Button("Sign In Again") {
                    Task {
                        isAuthorizing = true
                        defer { isAuthorizing = false }
                        if await appModel.reauthorizeSocialSession(), appModel.viewerDID == library.viewer {
                            await library.load()
                        }
                    }
                }
                .disabled(isAuthorizing)
                if isAuthorizing { ProgressView() }
            }
        } else if let message = library.errorMessage {
            ContentUnavailableView {
                Label("Podcasts Unavailable", systemImage: "headphones")
            } description: {
                Text(message)
            } actions: {
                Button("Retry") { Task { await library.load() } }
                    .disabled(library.isLoading)
            }
        } else {
            ContentUnavailableView {
                Label("No Podcasts", systemImage: "headphones")
            } description: {
                Text("Add a podcast to start listening.")
            } actions: {
                Button("Add Podcast", action: onAdd)
            }
        }
    }
}
