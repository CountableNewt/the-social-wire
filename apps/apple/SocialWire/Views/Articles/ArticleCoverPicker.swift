import SwiftUI
import UniformTypeIdentifiers

struct ArticleCoverPicker: View {
    let draft: PrivateArticleDraft?
    @Binding var change: ArticleCover.Change
    @Environment(SocialWireAppModel.self) private var appModel
    @State private var importing = false
    @State private var savedCover: ArticleCover?
    @State private var errorMessage: String?

    private var cover: ArticleCover? {
        switch change {
        case .keep: savedCover
        case .replace(let image): image
        case .remove: nil
        }
    }

    private var hasCover: Bool {
        if case .keep = change { return draft?.payload["coverAssetId"] != nil }
        return cover != nil
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let cover {
                Image(decorative: cover.preview, scale: 1)
                    .resizable().scaledToFit().frame(width: 84, height: 56)
                    .accessibilityLabel(cover.name)
            }
            Button(hasCover ? "Replace Cover" : "Add Cover") { importing = true }
            if hasCover {
                Button("Remove Cover") { change = .remove; errorMessage = nil }
            }
            Text(errorMessage ?? "JPEG, PNG, GIF, or WebP up to 1 MB")
                .font(.caption)
                .foregroundStyle(errorMessage == nil ? Color.secondary : .red)
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.jpeg, .png, .gif, .webP]) { result in
            do {
                let url = try result.get()
                let access = url.startAccessingSecurityScopedResource()
                defer { if access { url.stopAccessingSecurityScopedResource() } }
                let file = try FileHandle(forReadingFrom: url)
                defer { try? file.close() }
                let bytes = try file.read(upToCount: 1_000_001) ?? Data()
                change = .replace(try ArticleCover(data: bytes, name: url.lastPathComponent))
                errorMessage = nil
            } catch {
                errorMessage = error.localizedDescription
            }
        }
        .task(id: appModel.viewerDID) {
            savedCover = nil
            guard let draft, draft.payload["coverAssetId"] != nil, let viewer = appModel.viewerDID else { return }
            do {
                let client = try await appModel.xrpc.personalSpaceClient()
                guard client.did == viewer else { return }
                let image = try await ArticleCover.load(draft, reader: PrivateArticleDraftReader(client: client))
                guard !Task.isCancelled, appModel.viewerDID == viewer else { return }
                savedCover = image
            } catch {
                guard !Task.isCancelled, appModel.viewerDID == viewer, case .keep = change else { return }
                errorMessage = error.localizedDescription
            }
        }
    }
}
