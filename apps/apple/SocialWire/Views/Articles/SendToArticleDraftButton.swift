import SwiftUI

struct SendToArticleDraftButton: View {
    let url: URL
    @Environment(SocialWireAppModel.self) private var appModel
    @State private var isPresented = false

    var body: some View {
        if appModel.viewerDID != nil, url.scheme == "https", url.host != nil,
           url.user == nil, url.password == nil {
            Button("Send to Draft", systemImage: "square.and.pencil") { isPresented = true }
                .buttonStyle(.bordered)
                .sheet(isPresented: $isPresented) {
                    NavigationStack {
                        NewPrivateArticleView(sourceURL: url) {}
                    }
                }
        }
    }
}
