import SwiftUI

struct FolderAssignmentMenu: View {
    @Environment(SocialWireAppModel.self) private var appModel
    let publication: DiscoveredPublication

    var body: some View {
        Menu("Move to Folder", systemImage: "folder") {
            if publication.rssSubscriptionSources.count > 1 {
                ForEach(publication.rssSubscriptionSources, id: \.self) { source in
                    Menu(DiscoveredPublication.rssSourceLabel(source)) { folders(source: source) }
                }
            } else { folders(source: nil) }
        }
    }

    @ViewBuilder private func folders(source: String?) -> some View {
        Button("No Folder") { Task { await appModel.assign(publication, to: nil, source: source) } }
        ForEach(appModel.folders) { folder in
            Button(folder.value.name) { Task { await appModel.assign(publication, to: folder, source: source) } }
        }
    }
}
