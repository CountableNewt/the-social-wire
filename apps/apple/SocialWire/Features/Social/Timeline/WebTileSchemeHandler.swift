import Foundation
import WebKit

/// Serves validated, CID-verified DASL Web Tile resources and `/.well-known/web-tiles/*`
/// protocol modules on a per-instance isolated custom scheme inside `WKWebView`.
@MainActor
final class WebTileSchemeHandler: NSObject, WKURLSchemeHandler {
    typealias ResourceLoader = @Sendable (_ did: String, _ cid: String) async -> Data?

    private let scheme: String
    private let metadata: WebTileSocialMetadata
    private let resourcesByPath: [String: WebTileResource]
    private let loadResource: ResourceLoader
    private var activeTasks: [ObjectIdentifier: Task<Void, Never>] = [:]
    private var cancelledTasks: Set<ObjectIdentifier> = []

    init(scheme: String, metadata: WebTileSocialMetadata, loadResource: @escaping ResourceLoader) {
        self.scheme = scheme
        self.metadata = metadata
        self.resourcesByPath = Dictionary(uniqueKeysWithValues: metadata.resources.map { ($0.path, $0) })
        self.loadResource = loadResource
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: any WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url,
              url.scheme?.lowercased() == scheme.lowercased() else {
            respond(to: urlSchemeTask, status: 404, contentType: "text/plain; charset=utf-8", data: Data())
            return
        }

        let path = url.path.isEmpty ? "/" : url.path

        if path == "/.well-known/web-tiles/size.js" {
            respond(
                to: urlSchemeTask,
                status: 200,
                contentType: "text/javascript; charset=utf-8",
                data: Data(WebTileProtocolScripts.sizeProtocolModule.utf8)
            )
            return
        }
        if path == "/.well-known/web-tiles/link.js" {
            respond(
                to: urlSchemeTask,
                status: 200,
                contentType: "text/javascript; charset=utf-8",
                data: Data(WebTileProtocolScripts.linkProtocolModule.utf8)
            )
            return
        }

        guard let resource = resourcesByPath[path] else {
            respond(to: urlSchemeTask, status: 404, contentType: "text/plain; charset=utf-8", data: Data())
            return
        }

        let taskID = ObjectIdentifier(urlSchemeTask)
        let did = metadata.did
        let cid = resource.cid
        let loader = loadResource

        let fetchTask = Task { @MainActor [weak self] in
            let data = await loader(did, cid)
            guard let self else { return }
            self.activeTasks.removeValue(forKey: taskID)
            if self.cancelledTasks.remove(taskID) != nil || Task.isCancelled {
                return
            }
            guard let data else {
                self.respond(to: urlSchemeTask, status: 428, contentType: "text/plain; charset=utf-8", data: Data())
                return
            }
            self.respond(
                to: urlSchemeTask,
                status: 200,
                contentType: resource.contentType,
                additionalCSP: resource.headers?["content-security-policy"],
                extraHeaders: resource.headers,
                data: data
            )
        }
        activeTasks[taskID] = fetchTask
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: any WKURLSchemeTask) {
        let taskID = ObjectIdentifier(urlSchemeTask)
        cancelledTasks.insert(taskID)
        activeTasks.removeValue(forKey: taskID)?.cancel()
    }

    private func respond(
        to task: any WKURLSchemeTask,
        status: Int,
        contentType: String,
        additionalCSP: String? = nil,
        extraHeaders: [String: String]? = nil,
        data: Data
    ) {
        let url = task.request.url ?? URL(string: "\(scheme)://tile/")!
        var headers: [String: String] = [
            "Content-Type": contentType,
            "Content-Length": String(data.count),
            "Content-Security-Policy": WebTileProtocolScripts.contentSecurityPolicy(additional: additionalCSP),
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
        ]
        if let extraHeaders {
            for (key, value) in extraHeaders {
                let lower = key.lowercased()
                if lower == "content-language" || lower == "content-disposition" || lower == "permissions-policy" {
                    headers[key] = value
                }
            }
        }
        guard let response = HTTPURLResponse(
            url: url,
            statusCode: status,
            httpVersion: "HTTP/1.1",
            headerFields: headers
        ) else {
            task.didFailWithError(URLError(.cannotLoadFromNetwork))
            return
        }
        task.didReceive(response)
        if !data.isEmpty {
            task.didReceive(data)
        }
        task.didFinish()
    }
}
