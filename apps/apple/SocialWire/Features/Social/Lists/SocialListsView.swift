import Navigation
import SwiftUI

/// The viewer's Bluesky lists. Curation lists open as feeds of their members' posts.
struct SocialListsView: View {
    @Environment(AppServices.self) private var services
    @State private var model = SocialListsModel()

    var body: some View {
        Group {
            if model.lists.isEmpty, model.isLoading {
                ProgressView("Loading Lists")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if model.lists.isEmpty, model.didFail {
                ContentUnavailableView {
                    Label("Lists Unavailable", systemImage: "wifi.exclamationmark")
                } description: {
                    Text("The Social Wire couldn’t load your lists.")
                } actions: {
                    Button("Try Again") { Task { await model.refresh(services: services) } }
                        .buttonStyle(.borderedProminent)
                }
            } else if model.lists.isEmpty {
                ContentUnavailableView(
                    "No Lists",
                    systemImage: "list.bullet.rectangle",
                    description: Text("Lists you create on Bluesky will appear here.")
                )
            } else {
                List(model.lists) { list in
                    row(list)
                        .task { await model.loadMore(after: list, services: services) }
                }
                .listStyle(.plain)
            }
        }
        .roundedNavigationTitle("Lists", inlineTitleFont: .body.weight(.semibold))
        .task { await model.refresh(services: services) }
        .refreshable { await model.refresh(services: services) }
    }

    @ViewBuilder
    private func row(_ list: SocialListSummary) -> some View {
        if let uri = list.atURI {
            RouteLink(route: .list(uri)) { label(list) }
        } else {
            label(list)
        }
    }

    private func label(_ list: SocialListSummary) -> some View {
        HStack(spacing: 12) {
            AsyncImage(url: list.avatar) { image in
                image.resizable().scaledToFill()
            } placeholder: {
                Image(systemName: "list.bullet.rectangle.fill")
                    .resizable().scaledToFit().padding(8)
                    .foregroundStyle(.secondary)
            }
            .frame(width: 44, height: 44)
            .clipShape(.rect(cornerRadius: 10))

            VStack(alignment: .leading, spacing: 2) {
                Text(list.name).font(.headline)
                Text(list.purposeTitle)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
            if let count = list.listItemCount {
                Text(count.formatted())
                    .font(.subheadline.monospacedDigit())
                    .foregroundStyle(.secondary)
                    .accessibilityLabel("\(count) members")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(.rect)
    }
}
