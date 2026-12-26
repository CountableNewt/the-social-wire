import SwiftUI

struct StandardSiteArticleCardView: View {
    let article: StandardSiteSocialEmbed
    let thumbnailURL: URL?

    private var colors: PublicationCardColors? {
        guard let theme = article.theme else { return nil }
        return PublicationCardColors(background: theme.background, foreground: theme.foreground)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Link(destination: article.publicationUrl) {
                HStack(spacing: 8) {
                    AsyncImage(url: article.publicationIconUrl) { image in
                        image.resizable().scaledToFill()
                    } placeholder: {
                        Image(systemName: "newspaper.fill")
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                            .background(.fill.tertiary)
                    }
                    .frame(width: 28, height: 28)
                    .clipShape(.rect(cornerRadius: 6))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(article.publicationName).font(.caption.weight(.semibold)).lineLimit(1)
                        if let host = article.publicationUrl.host {
                            Text(host).font(.caption2).opacity(0.75).lineLimit(1)
                        }
                    }
                    Spacer(minLength: 0)
                    Image(systemName: "arrow.up.forward").font(.caption)
                }
                .contentShape(.rect)
            }
            .buttonStyle(.plain)

            Link(destination: article.articleUrl) {
                VStack(alignment: .leading, spacing: 8) {
                    if let thumbnailURL {
                        FeedMediaViewport(aspectRatio: 1.91, cornerRadius: 8) {
                            AsyncImage(url: thumbnailURL) { image in
                                image.resizable().scaledToFill()
                            } placeholder: {
                                Rectangle().fill(.fill.tertiary)
                            }
                        }
                    }
                    Text(article.title)
                        .font(.headline)
                        .lineLimit(3)
                        .fixedSize(horizontal: false, vertical: true)
                    if let description = article.description, !description.isEmpty {
                        Text(description)
                            .font(.subheadline)
                            .opacity(0.8)
                            .lineLimit(3)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
        }
        .padding(10)
        .foregroundStyle(colors?.foreground ?? .primary)
        .background(colors?.background ?? PublicationCardColors.defaultBackground, in: .rect(cornerRadius: 12))
        .overlay { RoundedRectangle(cornerRadius: 12).stroke(.separator, lineWidth: 0.5) }
    }
}
