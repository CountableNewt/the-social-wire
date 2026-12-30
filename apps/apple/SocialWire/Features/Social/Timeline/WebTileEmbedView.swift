import Feeds
import SwiftUI

#if canImport(UIKit)
import UIKit
private typealias PlatformTileImage = UIImage
#elseif canImport(AppKit)
import AppKit
private typealias PlatformTileImage = NSImage
#endif

/// Displays a DASL Web Tile as a static preview card first, loading the isolated
/// `WKWebView` only when the user explicitly taps "Run Tile".
struct WebTileEmbedView: View {
    let metadata: WebTileSocialMetadata
    let destination: URL?
    let fallbackThumbnailURL: URL?

    @Environment(AppServices.self) private var services
    @Environment(\.openURL) private var openURL

    @State private var isRunning = false
    @State private var runInstanceID = UUID()
    @State private var tileHeight: CGFloat
    @State private var loadState: WebTileLoadState = .loading
    @State private var screenshotImage: Image?
    @State private var iconImage: Image?
    @State private var pendingLink: WebTileLinkRequest?
    @State private var linkBridge = WebTileLinkBridge()
    @State private var launchFeedback = 0

    init(metadata: WebTileSocialMetadata, destination: URL? = nil, fallbackThumbnailURL: URL? = nil) {
        self.metadata = metadata
        self.destination = destination
        self.fallbackThumbnailURL = fallbackThumbnailURL
        _tileHeight = State(initialValue: WebTileProtocolScripts.initialHeight(for: metadata))
    }

    private var fallbackURL: URL {
        if let destination,
           destination.scheme?.lowercased() == "https",
           destination.user == nil, destination.password == nil {
            return destination
        }
        return metadata.fallbackURL
    }

    var body: some View {
        Group {
            if isRunning {
                runningView
            } else {
                previewCard
            }
        }
        .task(id: metadata.uri) {
            if let screenshot = metadata.screenshot,
               let data = await services.loadWebTileResource(metadata.did, screenshot.cid) {
                screenshotImage = decodeImage(from: data)
            }
            if let icon = metadata.icon,
               let data = await services.loadWebTileResource(metadata.did, icon.cid) {
                iconImage = decodeImage(from: data)
            }
        }
        .alert(
            "Open External Link?",
            isPresented: Binding(
                get: { pendingLink != nil },
                set: { presented in
                    if !presented, let current = pendingLink {
                        linkBridge.resolve(requestID: current.protocolRequestID, opened: false)
                        pendingLink = nil
                    }
                }
            ),
            presenting: pendingLink
        ) { request in
            Button("Open Link") {
                openURL(request.url)
                linkBridge.resolve(requestID: request.protocolRequestID, opened: true)
                pendingLink = nil
            }
            Button("Cancel", role: .cancel) {
                linkBridge.resolve(requestID: request.protocolRequestID, opened: false)
                pendingLink = nil
            }
        } message: { request in
            Text("This Web Tile wants to open:\n\(request.url.absoluteString)")
        }
        .sensoryFeedback(.impact(weight: .light), trigger: launchFeedback)
    }

    private var previewCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let screenshotImage {
                FeedMediaViewport(aspectRatio: 1.91, cornerRadius: 8) {
                    screenshotImage
                        .resizable()
                        .scaledToFill()
                }
            } else if let fallbackThumbnailURL {
                FeedMediaViewport(aspectRatio: 1.91, cornerRadius: 8) {
                    AsyncImage(url: fallbackThumbnailURL) { image in
                        image.resizable().scaledToFill()
                    } placeholder: {
                        Rectangle().fill(.fill.tertiary)
                    }
                }
            }

            HStack(alignment: .top, spacing: 10) {
                Group {
                    if let iconImage {
                        iconImage
                            .resizable()
                            .scaledToFill()
                    } else {
                        Image(systemName: "square.grid.2x2")
                            .font(.body)
                            .foregroundStyle(.secondary)
                    }
                }
                .frame(width: 36, height: 36)
                .background(.fill.tertiary)
                .clipShape(.rect(cornerRadius: 8))

                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Text(metadata.name)
                            .font(.headline)
                            .lineLimit(2)
                        Text("Web Tile")
                            .font(.caption2.weight(.medium))
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(.fill.tertiary, in: Capsule())
                    }

                    if let description = metadata.description, !description.isEmpty {
                        Text(description)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .lineLimit(3)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: 0)
            }

            HStack(spacing: 8) {
                Button {
                    loadState = .loading
                    runInstanceID = UUID()
                    isRunning = true
                    launchFeedback += 1
                } label: {
                    Label("Run Tile", systemImage: "play.fill")
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.small)

                Link(destination: fallbackURL) {
                    Label("Open Externally", systemImage: "arrow.up.forward.app")
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background {
            RoundedRectangle(cornerRadius: 12)
                .fill(PublicationCardColors.defaultBackground)
        }
        .overlay {
            RoundedRectangle(cornerRadius: 12).stroke(.separator, lineWidth: 0.5)
        }
        .clipShape(.rect(cornerRadius: 12))
    }

    private var runningView: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(metadata.name)
                        .font(.caption.weight(.semibold))
                        .lineLimit(1)
                    Text("Sandboxed Web Tile · No Network Access")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
                Link(destination: fallbackURL) {
                    Image(systemName: "arrow.up.forward.app")
                        .accessibilityLabel("Open Externally")
                }
                .buttonStyle(.bordered)
                .controlSize(.mini)

                Button {
                    isRunning = false
                } label: {
                    Label("Close Tile", systemImage: "xmark")
                }
                .buttonStyle(.bordered)
                .controlSize(.mini)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(.fill.quaternary)

            Divider()

            ZStack {
                if loadState == .failed {
                    VStack(spacing: 10) {
                        Text("This Web Tile could not start in the sandbox.")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                        HStack(spacing: 8) {
                            Button("Retry") {
                                loadState = .loading
                                runInstanceID = UUID()
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)

                            Link("Open Externally", destination: fallbackURL)
                                .buttonStyle(.bordered)
                                .controlSize(.small)
                        }
                    }
                    .padding(16)
                    .frame(maxWidth: .infinity, minHeight: 160)
                } else {
                    WebTileWebView(
                        metadata: metadata,
                        linkBridge: linkBridge,
                        loadResource: { did, cid in
                            await services.loadWebTileResource(did, cid)
                        },
                        onHeightChange: { height in
                            tileHeight = height
                        },
                        onLoadStateChange: { state in
                            loadState = state
                        },
                        onRequestOpenLink: { request in
                            pendingLink = request
                        }
                    )
                    .id(runInstanceID)
                    .frame(maxWidth: .infinity)
                    .frame(height: tileHeight)

                    if loadState == .loading {
                        ProgressView("Starting Sandboxed Tile…")
                            .font(.caption)
                            .padding(12)
                            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 10))
                    }
                }
            }
        }
        .background {
            RoundedRectangle(cornerRadius: 12)
                .fill(PublicationCardColors.defaultBackground)
        }
        .overlay {
            RoundedRectangle(cornerRadius: 12).stroke(.separator, lineWidth: 0.5)
        }
        .clipShape(.rect(cornerRadius: 12))
    }

    private func decodeImage(from data: Data) -> Image? {
        #if canImport(UIKit)
        guard let image = PlatformTileImage(data: data) else { return nil }
        return Image(uiImage: image)
        #elseif canImport(AppKit)
        guard let image = PlatformTileImage(data: data) else { return nil }
        return Image(nsImage: image)
        #else
        return nil
        #endif
    }
}
