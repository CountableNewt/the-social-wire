import SwiftUI
import WebKit

struct WebTileLinkRequest: Identifiable, Sendable {
    let id = UUID()
    let url: URL
    let protocolRequestID: String?
}

@MainActor
final class WebTileLinkBridge {
    weak var webView: WKWebView?

    func resolve(requestID: String?, opened: Bool) {
        guard let requestID, let webView else { return }
        let escapedID = requestID.replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "'", with: "\\'")
        let flag = opened ? "true" : "false"
        webView.evaluateJavaScript("window.__tswTileLinkResolve?.('\(escapedID)', \(flag))")
    }
}

@MainActor
final class WebTileWebCoordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    let scheme: String
    let metadata: WebTileSocialMetadata
    let linkBridge: WebTileLinkBridge
    var onHeightChange: (CGFloat) -> Void
    var onLoadStateChange: (WebTileLoadState) -> Void
    var onRequestOpenLink: (WebTileLinkRequest) -> Void
    private(set) var hasStartedLoad = false

    init(
        scheme: String,
        metadata: WebTileSocialMetadata,
        linkBridge: WebTileLinkBridge,
        onHeightChange: @escaping (CGFloat) -> Void,
        onLoadStateChange: @escaping (WebTileLoadState) -> Void,
        onRequestOpenLink: @escaping (WebTileLinkRequest) -> Void
    ) {
        self.scheme = scheme
        self.metadata = metadata
        self.linkBridge = linkBridge
        self.onHeightChange = onHeightChange
        self.onLoadStateChange = onLoadStateChange
        self.onRequestOpenLink = onRequestOpenLink
    }

    func startIfNeeded(in webView: WKWebView) {
        guard !hasStartedLoad else { return }
        hasStartedLoad = true
        linkBridge.webView = webView

        WKContentRuleListStore.default().compileContentRuleList(
            forIdentifier: "tsw-web-tile-block-network-v1",
            encodedContentRuleList: WebTileProtocolScripts.blockExternalNetworkRuleListJSON
        ) { [weak webView, scheme] ruleList, _ in
            Task { @MainActor in
                guard let webView else { return }
                if let ruleList {
                    webView.configuration.userContentController.add(ruleList)
                }
                if let rootURL = URL(string: "\(scheme)://tile/") {
                    webView.load(URLRequest(url: rootURL))
                }
            }
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        onLoadStateChange(.ready)
        sendCurrentSize(to: webView, width: webView.bounds.width, height: webView.bounds.height, requestID: nil)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) {
        onLoadStateChange(.failed)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) {
        onLoadStateChange(.failed)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        onLoadStateChange(.failed)
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.cancel)
            return
        }
        let targetScheme = url.scheme?.lowercased() ?? ""
        if targetScheme == scheme.lowercased() {
            decisionHandler(.allow)
            return
        }
        if navigationAction.navigationType == .linkActivated,
           (targetScheme == "https" || targetScheme == "http") {
            onRequestOpenLink(WebTileLinkRequest(url: url, protocolRequestID: nil))
        }
        decisionHandler(.cancel)
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url,
           let targetScheme = url.scheme?.lowercased(),
           (targetScheme == "https" || targetScheme == "http"),
           navigationAction.navigationType == .linkActivated {
            onRequestOpenLink(WebTileLinkRequest(url: url, protocolRequestID: nil))
        }
        return nil
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping @MainActor @Sendable () -> Void
    ) {
        completionHandler()
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping @MainActor @Sendable (Bool) -> Void
    ) {
        completionHandler(false)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptTextInputPanelWithPrompt prompt: String,
        defaultText: String?,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping @MainActor @Sendable (String?) -> Void
    ) {
        completionHandler(nil)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any] else { return }
        if message.name == WebTileProtocolScripts.sizeMessageHandlerName {
            let action = body["action"] as? String
            let requestID = body["id"] as? String
            let width = max(WebTileProtocolScripts.minTileDimension, message.webView?.bounds.width ?? 320)
            if action == "request", let requestedHeight = body["height"] as? NSNumber {
                let clamped = WebTileProtocolScripts.clampHeight(CGFloat(requestedHeight.doubleValue), sizing: metadata.sizing)
                onHeightChange(clamped)
                if let webView = message.webView {
                    sendCurrentSize(to: webView, width: width, height: clamped, requestID: requestID)
                }
            } else if action == "listen", let webView = message.webView {
                sendCurrentSize(to: webView, width: width, height: max(WebTileProtocolScripts.minTileDimension, webView.bounds.height), requestID: nil)
            }
        } else if message.name == WebTileProtocolScripts.linkMessageHandlerName {
            let requestID = body["id"] as? String
            let activated = body["activated"] as? Bool ?? false
            guard activated,
                  let rawURL = body["url"] as? String,
                  let url = URL(string: rawURL),
                  let targetScheme = url.scheme?.lowercased(),
                  targetScheme == "https" || targetScheme == "http" else {
                linkBridge.resolve(requestID: requestID, opened: false)
                return
            }
            onRequestOpenLink(WebTileLinkRequest(url: url, protocolRequestID: requestID))
        }
    }

    private func sendCurrentSize(to webView: WKWebView, width: CGFloat, height: CGFloat, requestID: String?) {
        let w = Int(max(WebTileProtocolScripts.minTileDimension, width.rounded()))
        let h = Int(max(WebTileProtocolScripts.minTileDimension, height.rounded()))
        let maxH = Int(WebTileProtocolScripts.defaultMaxHeight)
        let idJSON = requestID.map { "\"\($0.replacingOccurrences(of: "\"", with: ""))\"" } ?? "null"
        let js = """
        window.__tswTileSizeNotify?.({
          id: \(idJSON),
          size: { width: \(w), height: \(h), limits: { minWidth: 48, minHeight: 48, maxWidth: \(w), maxHeight: \(maxH) } }
        });
        """
        webView.evaluateJavaScript(js)
    }
}

enum WebTileLoadState: Equatable {
    case loading
    case ready
    case failed
}

@MainActor
private func buildTileWebView(
    coordinator: WebTileWebCoordinator,
    metadata: WebTileSocialMetadata,
    loadResource: @escaping WebTileSchemeHandler.ResourceLoader
) -> WKWebView {
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    #if os(iOS)
    configuration.allowsInlineMediaPlayback = true
    configuration.allowsPictureInPictureMediaPlayback = false
    configuration.mediaTypesRequiringUserActionForPlayback = .all
    #else
    configuration.mediaTypesRequiringUserActionForPlayback = .all
    #endif

    let controller = WKUserContentController()
    controller.add(coordinator, name: WebTileProtocolScripts.sizeMessageHandlerName)
    controller.add(coordinator, name: WebTileProtocolScripts.linkMessageHandlerName)
    if let fitScript = WebTileProtocolScripts.autoFitBootstrapScript(fit: metadata.sizing?.fit) {
        controller.addUserScript(WKUserScript(source: fitScript, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
    }
    configuration.userContentController = controller

    let handler = WebTileSchemeHandler(scheme: coordinator.scheme, metadata: metadata, loadResource: loadResource)
    configuration.setURLSchemeHandler(handler, forURLScheme: coordinator.scheme)

    let webView = WKWebView(frame: .zero, configuration: configuration)
    webView.navigationDelegate = coordinator
    webView.uiDelegate = coordinator
    webView.allowsBackForwardNavigationGestures = false
    #if os(iOS)
    webView.isOpaque = false
    webView.backgroundColor = .clear
    webView.scrollView.bounces = false
    #endif
    return webView
}

@MainActor
private func teardownTileWebView(_ webView: WKWebView) {
    webView.stopLoading()
    webView.navigationDelegate = nil
    webView.uiDelegate = nil
    webView.configuration.userContentController.removeScriptMessageHandler(forName: WebTileProtocolScripts.sizeMessageHandlerName)
    webView.configuration.userContentController.removeScriptMessageHandler(forName: WebTileProtocolScripts.linkMessageHandlerName)
    webView.configuration.userContentController.removeAllContentRuleLists()
}

#if canImport(UIKit)
import UIKit

struct WebTileWebView: UIViewRepresentable {
    let metadata: WebTileSocialMetadata
    let linkBridge: WebTileLinkBridge
    let loadResource: WebTileSchemeHandler.ResourceLoader
    let onHeightChange: (CGFloat) -> Void
    let onLoadStateChange: (WebTileLoadState) -> Void
    let onRequestOpenLink: (WebTileLinkRequest) -> Void

    func makeCoordinator() -> WebTileWebCoordinator {
        let token = UUID().uuidString.lowercased().replacingOccurrences(of: "-", with: "").prefix(12)
        return WebTileWebCoordinator(
            scheme: "tswtile-\(token)",
            metadata: metadata,
            linkBridge: linkBridge,
            onHeightChange: onHeightChange,
            onLoadStateChange: onLoadStateChange,
            onRequestOpenLink: onRequestOpenLink
        )
    }

    func makeUIView(context: Context) -> WKWebView {
        let webView = buildTileWebView(coordinator: context.coordinator, metadata: metadata, loadResource: loadResource)
        context.coordinator.startIfNeeded(in: webView)
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        context.coordinator.onHeightChange = onHeightChange
        context.coordinator.onLoadStateChange = onLoadStateChange
        context.coordinator.onRequestOpenLink = onRequestOpenLink
    }

    static func dismantleUIView(_ webView: WKWebView, coordinator: WebTileWebCoordinator) {
        teardownTileWebView(webView)
    }
}
#else
import AppKit

struct WebTileWebView: NSViewRepresentable {
    let metadata: WebTileSocialMetadata
    let linkBridge: WebTileLinkBridge
    let loadResource: WebTileSchemeHandler.ResourceLoader
    let onHeightChange: (CGFloat) -> Void
    let onLoadStateChange: (WebTileLoadState) -> Void
    let onRequestOpenLink: (WebTileLinkRequest) -> Void

    func makeCoordinator() -> WebTileWebCoordinator {
        let token = UUID().uuidString.lowercased().replacingOccurrences(of: "-", with: "").prefix(12)
        return WebTileWebCoordinator(
            scheme: "tswtile-\(token)",
            metadata: metadata,
            linkBridge: linkBridge,
            onHeightChange: onHeightChange,
            onLoadStateChange: onLoadStateChange,
            onRequestOpenLink: onRequestOpenLink
        )
    }

    func makeNSView(context: Context) -> WKWebView {
        let webView = buildTileWebView(coordinator: context.coordinator, metadata: metadata, loadResource: loadResource)
        context.coordinator.startIfNeeded(in: webView)
        return webView
    }

    func updateNSView(_ webView: WKWebView, context: Context) {
        context.coordinator.onHeightChange = onHeightChange
        context.coordinator.onLoadStateChange = onLoadStateChange
        context.coordinator.onRequestOpenLink = onRequestOpenLink
    }

    static func dismantleNSView(_ webView: WKWebView, coordinator: WebTileWebCoordinator) {
        teardownTileWebView(webView)
    }
}
#endif
