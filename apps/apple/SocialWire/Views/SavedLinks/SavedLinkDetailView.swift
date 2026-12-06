import SwiftUI

struct SavedLinkDetailView: View {
    @Environment(SocialWireAppModel.self) private var appModel

    let save: MergedLatrSave
    @State private var socialEntry: EntryDetail?
    @State private var loadedSaveID: String?

    private var isArchivedView: Bool {
        appModel.readerListSource == .archive || save.state == "archived"
    }

    private var previewURL: URL? {
        if let directURL = SavedLinkEmbedURL.previewURL(for: save) {
            return directURL
        }
        guard save.subjectUri?.hasPrefix("at://") == true else { return nil }
        return socialEntry?.canonicalURL
    }

    var body: some View {
        Group {
            if save.subjectUri?.hasPrefix("at://") == true && loadedSaveID != save.id {
                ProgressView("Loading Article Labels…")
            } else {
            ArticleModerationGate(id: save.id, labels: (save.contentLabels ?? []) + (socialEntry?.contentLabels ?? [])) {
            if let url = previewURL {
                VStack(spacing: 0) {
                    SavedLinkToolbar(
                        save: save,
                        resolvedURL: url,
                        isArchivedView: isArchivedView
                    )
                    .padding(.horizontal)
                    .padding(.vertical, 8)

                    WebPreview(url: url)
                        .accessibilityLabel("Article content")
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            } else {
                ContentUnavailableView(
                    "Preview Unavailable",
                    systemImage: "archivebox",
                    description: Text("This saved item does not have a readable web URL yet.")
                )
            }
            }
            }
        }
        .task(id: save.id) {
            await loadSocialEntry()
        }
    }

    private func loadSocialEntry() async {
        let requestedID = save.id
        let detail = await appModel.savedLinkSocialEntry(for: save)
        guard !Task.isCancelled, save.id == requestedID else { return }
        socialEntry = detail
        loadedSaveID = requestedID
    }
}
