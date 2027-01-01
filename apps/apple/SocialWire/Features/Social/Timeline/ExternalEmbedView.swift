import Feeds
import SwiftUI

struct ExternalEmbedView: View {
    private let source: TimelineExternalEmbed
    private let webTileOverride: WebTileReference?
    @State private var resolved: TimelineExternalEmbed?
    @State private var repository: (url: URL, metadata: TangledRepositoryMetadata)?
    @State private var forgeDetail: (url: URL, metadata: ForgeDetailMetadata)?
    @State private var article: (url: URL, metadata: StandardSiteSocialEmbed)?
    @State private var webTile: (reference: WebTileReference, metadata: WebTileSocialMetadata)?

    private var tileReference: WebTileReference? {
        webTileOverride ?? WebTileReference.parse(source.uri.absoluteString)
    }

    private var embed: TimelineExternalEmbed {
        guard let resolved, resolved.uri == source.uri else { return source }
        return source.attachingStandardSite(resolved.standardSite)
            .attachingTangledString(resolved.tangledString)
            .attachingAtmoRsvp(resolved.atmoRsvp)
    }

    @Environment(AppServices.self) private var services
    @State private var subscriptionURI: String?
    @State private var recommendURI: String?
    @State private var isUpdatingSubscription = false
    @State private var isUpdatingRecommend = false
    @State private var actionFeedback = 0
    @State private var showsGIFViewer = false
    @State private var loadedGIFAspectRatio: CGFloat?

    init(embed: TimelineExternalEmbed, webTileOverride: WebTileReference? = nil) {
        self.source = embed
        self.webTileOverride = webTileOverride
        _subscriptionURI = State(initialValue: embed.standardSite?.viewerSubscriptionURI)
        _recommendURI = State(initialValue: embed.standardSite?.viewerRecommendURI)
    }

    var body: some View {
        Group {
            if let gifMediaURL {
                Button {
                    showsGIFViewer = true
                } label: {
                    FeedMediaViewport(aspectRatio: loadedGIFAspectRatio ?? CGFloat(embed.gifAspectRatio ?? 1.2)) {
                        AnimatedImageView(url: gifMediaURL, contentMode: .fit) { ratio in
                            loadedGIFAspectRatio = ratio
                        }
                    }
                    .overlay(alignment: .bottomTrailing) {
                        if !gifAltText.isEmpty {
                            AltTextBadge(hasAltText: true)
                                .padding(8)
                        }
                    }
                }
                .buttonStyle(.plain)
                .frame(maxWidth: .infinity)
                .accessibilityLabel(embed.title.isEmpty ? "Animated GIF" : embed.title)
                .accessibilityHint("Opens the full-screen image viewer")
            } else if let player = ExternalMediaURL.youtubePlayer(embed.uri) {
                ExternalMediaEmbedView(player: .youtube(player), destination: embed.uri, title: embed.title,
                                       description: embed.description, thumbnail: embed.thumbnailURL)
            } else if SocialWireAPIEnvironment.streamplaceEnabled,
                      let player = ExternalMediaURL.streamplacePlaylist(embed.uri) {
                ExternalMediaEmbedView(player: .stream(player), destination: embed.uri, title: embed.title,
                                       description: embed.description, thumbnail: embed.thumbnailURL)
            } else if let webTile, webTile.reference == tileReference {
                WebTileEmbedView(
                    metadata: webTile.metadata,
                    destination: embed.uri,
                    fallbackThumbnailURL: embed.thumbnailURL
                )
            } else if let atmoRsvp = embed.atmoRsvp {
                AtmoRsvpEmbedView(
                    metadata: atmoRsvp,
                    destination: embed.uri,
                    thumbnailURL: embed.thumbnailURL
                )
            } else if let forgeDetail, forgeDetail.url == embed.uri {
                ForgeDetailEmbedView(metadata: forgeDetail.metadata, destination: embed.uri,
                                     fallbackTitle: embed.title, fallbackDescription: embed.description)
            } else if let repository, repository.url == embed.uri {
                TangledRepositoryEmbedView(metadata: repository.metadata, destination: embed.uri)
            } else if let tangledString = embed.tangledString {
                TangledStringEmbedView(metadata: tangledString, destination: embed.uri)
            } else if let article, article.url == embed.uri {
                ArticleModerationGate(id: article.metadata.documentUri, labels: article.metadata.contentLabels) {
                    VStack(alignment: .leading, spacing: 8) {
                        StandardSiteArticleCardView(article: article.metadata, thumbnailURL: embed.thumbnailURL)
                        if let metadata = embed.standardSite {
                            standardSiteActionRow(metadata)
                        }
                    }
                }
            } else {
                standardEmbed
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .task(id: source) {
            let updated = await services.resolveExternalEmbed(source)
            guard !Task.isCancelled else { return }
            resolved = updated
            subscriptionURI = updated.standardSite?.viewerSubscriptionURI
            recommendURI = updated.standardSite?.viewerRecommendURI
        }
        .task(id: tileReference) {
            webTile = nil
            guard let tileRef = tileReference else { return }
            let resolvedTile = await services.resolveWebTile(tileRef)
            guard !Task.isCancelled else { return }
            webTile = resolvedTile.map { (tileRef, $0) }
        }
        .task(id: source.uri) {
            article = nil
            guard tileReference == nil, source.animatedGIFURL == nil, ExternalMediaURL.youtubePlayer(source.uri) == nil,
                  ExternalMediaURL.streamplacePlaylist(source.uri) == nil,
                  TangledStringMetadataCache.reference(source.uri) == nil,
                  TangledRepositoryCache.reference(source.uri) == nil,
                  ForgeDetailCache.reference(source.uri) == nil,
                  source.uri.host?.lowercased() != "atmo.rsvp" else { return }
            let result = await services.resolveStandardSiteArticle(source.uri)
            guard !Task.isCancelled else { return }
            article = result.map { (source.uri, $0) }
        }
        .task(id: source.uri) {
            repository = nil
            let base = await TangledRepositoryCache.shared.basicMetadata(for: source.uri)
            guard !Task.isCancelled else { return }
            repository = base.map { (source.uri, $0) }
            guard base != nil else { return }
            let details = await TangledRepositoryCache.shared.metadata(for: source.uri)
            guard !Task.isCancelled else { return }
            repository = details.map { (source.uri, $0) }
            let complete = await TangledRepositoryCache.shared.metadataWithLanguages(for: source.uri)
            guard !Task.isCancelled else { return }
            repository = complete.map { (source.uri, $0) }
        }
        .task(id: source.uri) {
            forgeDetail = nil
            let result = await ForgeDetailCache.shared.metadata(for: source.uri)
            guard !Task.isCancelled else { return }
            forgeDetail = result.map { (source.uri, $0) }
        }
        .onChange(of: embed.uri) { loadedGIFAspectRatio = nil }
        .accessibilityHint(
            gifMediaURL == nil ? "Opens the linked article" : "Opens the full-screen image viewer"
        )
        .socialMediaViewer(isPresented: $showsGIFViewer) {
            if let gifMediaURL {
                FullScreenImageViewer(
                    images: [TimelineImage(
                        thumbnailURL: gifMediaURL,
                        fullsizeURL: gifMediaURL,
                        altText: embed.description.isEmpty ? embed.title : embed.description
                    )],
                    selectedImageID: gifMediaURL
                )
            }
        }
    }

    private var cardColors: PublicationCardColors? {
        guard let article, article.url == embed.uri, let theme = article.metadata.theme else { return nil }
        return PublicationCardColors(background: theme.background, foreground: theme.foreground)
    }

    private var standardEmbed: some View {
        VStack(alignment: .leading, spacing: 8) {
            VStack(alignment: .leading, spacing: 10) {
                Link(destination: embed.uri) {
                VStack(alignment: .leading, spacing: 10) {
                    if let thumbnailURL = embed.thumbnailURL {
                        FeedMediaViewport(aspectRatio: 1.91, cornerRadius: 8) {
                            AsyncImage(url: thumbnailURL) { image in
                                image.resizable().scaledToFill()
                            } placeholder: {
                                Rectangle().fill(.fill.tertiary)
                            }
                        }
                    }

                    if let siteName = embed.displaySiteName {
                        Text(siteName)
                            .font(.caption)
                            .foregroundStyle(cardColors?.foreground ?? .secondary)
                            .lineLimit(1)
                    }

                    Text(embed.title)
                        .font(.headline)
                        .foregroundStyle(cardColors?.foreground ?? .primary)
                        .lineLimit(3)
                        .fixedSize(horizontal: false, vertical: true)

                    if !embed.description.isEmpty {
                        Text(embed.description)
                            .font(.subheadline)
                            .foregroundStyle(cardColors?.foreground ?? .secondary)
                            .lineLimit(3)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                }
                .buttonStyle(.plain)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(.rect)

                if let metadata = embed.standardSite {
                    publicationByline(metadata)
                }
            }
            .padding(10)
            .foregroundStyle(cardColors?.foreground ?? .primary)
            .background {
                RoundedRectangle(cornerRadius: 12)
                    .fill(cardColors?.background ?? PublicationCardColors.defaultBackground)
            }
            .overlay {
                RoundedRectangle(cornerRadius: 12).stroke(.separator, lineWidth: 0.5)
            }
            .clipShape(.rect(cornerRadius: 12))

            if let metadata = embed.standardSite {
                standardSiteActionRow(metadata)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .sensoryFeedback(.selection, trigger: actionFeedback)
    }

    private func publicationByline(_ metadata: StandardSiteEmbedMetadata) -> some View {
        HStack(spacing: 8) {
            AsyncImage(url: metadata.logoURL) { image in image.resizable().scaledToFill() }
                placeholder: { Image(systemName: "newspaper.fill") }
                .frame(width: 28, height: 28)
                .clipShape(.rect(cornerRadius: 6))
            Text(metadata.publicationName)
                .font(.caption.weight(.semibold))
                .lineLimit(1)
            Text("•")
                .foregroundStyle(cardColors?.foreground ?? .secondary)
            HStack(spacing: 4) {
                AsyncImage(url: metadata.authorAvatarURL) { image in
                    image.resizable().scaledToFill()
                } placeholder: {
                    Image(systemName: "person.circle.fill")
                        .foregroundStyle(.gray)
                }
                .frame(width: 18, height: 18)
                .clipShape(.circle)

                Text("by \(metadata.authorName ?? "Author")")
                    .font(.caption)
                    .foregroundStyle(cardColors?.foreground ?? .secondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .frame(height: 28)
    }

    private var gifMediaURL: URL? {
        embed.animatedGIFURL
    }

    private var gifAltText: String {
        embed.description.isEmpty ? embed.title : embed.description
    }

    private func standardSiteActionRow(_ metadata: StandardSiteEmbedMetadata) -> some View {
        HStack(spacing: 6) {
            ScrollView(.horizontal) {
            HStack(spacing: 6) {
            Link(destination: embed.uri) {
                HStack(spacing: 4) {
                    Text("Read Article")
                        .lineLimit(1)
                        .minimumScaleFactor(0.72)
                        .allowsTightening(true)
                    Image(systemName: "arrow.up.forward.app")
                }
            }

            Link(destination: metadata.publicationURL) {
                HStack(spacing: 4) {
                    Text("Open Publication")
                        .lineLimit(1)
                        .minimumScaleFactor(0.72)
                        .allowsTightening(true)
                    Image(systemName: "arrow.up.forward.app")
                }
            }

            }
            }
            .scrollIndicators(.hidden)
            .scrollBounceBehavior(.basedOnSize)

            Menu {
                Button {
                    updateSubscription(metadata)
                } label: {
                    Label(
                        subscriptionURI == nil ? "Subscribe" : "Unsubscribe",
                        systemImage: subscriptionURI == nil ? "plus.circle" : "minus.circle"
                    )
                }
                .disabled(isUpdatingSubscription)

                Button {
                    updateRecommend(metadata)
                } label: {
                    Label(
                        recommendURI == nil ? "Recommend" : "Unrecommend",
                        systemImage: recommendURI == nil ? "hand.thumbsup" : "hand.thumbsup.fill"
                    )
                }
                .disabled(isUpdatingRecommend || metadata.documentURI.isEmpty)
            } label: {
                Image(systemName: "ellipsis")
                    .frame(minWidth: 24, minHeight: 24)
            }
            .accessibilityLabel("More")
            .fixedSize()
        }
        .buttonStyle(ThemeChipButtonStyle())
        .frame(height: 34)
    }

    private func updateSubscription(_ metadata: StandardSiteEmbedMetadata) {
        guard !isUpdatingSubscription else { return }
        isUpdatingSubscription = true
        Task {
            defer { isUpdatingSubscription = false }
            do {
                subscriptionURI = try await services.updatePublicationSubscription(
                    metadata.publicationURI,
                    subscriptionURI
                )
                actionFeedback += 1
            } catch {
                return
            }
        }
    }

    private func updateRecommend(_ metadata: StandardSiteEmbedMetadata) {
        guard !isUpdatingRecommend, !metadata.documentURI.isEmpty else { return }
        isUpdatingRecommend = true
        Task {
            defer { isUpdatingRecommend = false }
            do {
                recommendURI = try await services.updateDocumentRecommend(
                    metadata.documentURI,
                    recommendURI
                )
                actionFeedback += 1
            } catch {
                return
            }
        }
    }
}
