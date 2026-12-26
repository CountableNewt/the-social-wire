#if os(macOS)
import SwiftData
import SwiftUI

struct DetachedArticleWindow: View {
    @Environment(SocialWireAppModel.self) private var appModel
    @Environment(\.modelContext) private var modelContext

    let entryID: String?
    @State private var entry: EntryDetail?
    @State private var isLoading = true

    var body: some View {
        NavigationStack {
            if let entry {
                EntryDetailView(entry: entry)
            } else if isLoading {
                ProgressView()
            } else {
                ContentUnavailableView("Article Unavailable", systemImage: "doc.text")
            }
        }
        .task(id: appModel.viewerDID) {
            entry = nil
            isLoading = true
            defer { isLoading = false }
            guard let entryID, let viewer = appModel.viewerDID else { return }

            if let selected = appModel.selectedEntry, selected.entryId == entryID {
                entry = selected
                return
            }
            let cache = ReaderCacheCoordinator(modelContext: modelContext)
            if let cached = try? cache.entryDetail(entryID) {
                entry = cached
                return
            }
            guard let loaded = try? await appModel.publicationsService.entryDetail(entryId: entryID),
                  !Task.isCancelled, appModel.viewerDID == viewer else { return }
            entry = loaded
            try? cache.upsertEntryDetail(loaded)
        }
    }
}
#endif
