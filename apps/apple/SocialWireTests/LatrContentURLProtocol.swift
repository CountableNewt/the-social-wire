import Foundation
import Testing
@testable import SocialWire

/// Exercises the real client signing, nonce retry, decoding, and pagination paths.
final class LatrContentURLProtocol: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        do {
            let url = try #require(request.url)
            let route = url.lastPathComponent
            #expect(request.value(forHTTPHeaderField: "Authorization") == "DPoP fixture-access")
            #expect(request.value(forHTTPHeaderField: "DPoP") != nil)
            if url.host == "pds.example.test" {
                // Upstream proof preparation advances the PDS nonce through a public
                // listRecords probe. These are PDS requests, not gateway proxy hops.
                #expect(route == "com.atproto.repo.listRecords")
                #expect(request.httpMethod == "GET")
                let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
                #expect(query.first { $0.name == "collection" }?.value == "community.lexicon.bookmarks.bookmark")
                #expect(query.first { $0.name == "limit" }?.value == "1")
                respond(["records": []], headers: ["DPoP-Nonce": "fixture-pds-\(UUID().uuidString)"])
                return
            }
            #expect(url.host == LatrGatewayEnvironment.transportBaseURL.host)
            #expect(request.value(forHTTPHeaderField: ATProtoSessionDPoP.headerName) != nil)
            if route == "app.thesocialwire.appview.listEntries" {
                respond(["entries": []])
                return
            }
            #expect(request.value(forHTTPHeaderField: LatrGatewayEnvironment.latrGatewayDPoPHeaderName) != nil)
            if route == "link.latr.bookmarks.migrateLegacy" {
                respond(["error": "MigrationUnavailable", "message": "MigrationUnavailable"], status: 503)
                return
            }
            #expect(request.value(forHTTPHeaderField: "X-ATProto-Upstream-DPoP") != nil)
            if route == "link.latr.bookmarks.listBookmarks" {
                let proof = try #require(request.value(forHTTPHeaderField: "DPoP"))
                let payload = try #require(proof.split(separator: ".").dropFirst().first)
                var base64 = String(payload).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
                base64 += String(repeating: "=", count: (4 - base64.count % 4) % 4)
                let data = try #require(Data(base64Encoded: base64))
                let claims = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
                if claims["nonce"] as? String != "fixture-nonce" {
                    respond(["error": "use_dpop_nonce"], status: 401, headers: ["DPoP-Nonce": "fixture-nonce"])
                    return
                }
                let cursor = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "cursor" }?.value
                let archived = cursor != nil
                var body: [String: Any] = ["bookmarks": [Self.bookmark(archived: archived)]]
                if !archived { body["cursor"] = "page-two" }
                respond(body)
            } else {
                respond(["error": "UnexpectedRoute"], status: 404)
            }
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    private static func bookmark(archived: Bool) -> [String: Any] {
        let key = archived ? "archived" : "active"
        let uri = "at://did:plc:reader/community.lexicon.bookmarks.bookmark/\(key)"
        let subject = archived ? "at://did:plc:author/site.standard.document/story" : "https://publisher.example/story"
        return [
            "uri": uri, "cid": "fixture-cid",
            "value": ["$type": "community.lexicon.bookmarks.bookmark", "subject": subject,
                      "createdAt": "2026-11-26T12:00:00Z", "tags": ["Reading"]],
            "metadataRecord": [
                "uri": "at://did:plc:reader/link.latr.bookmarks.metadata/\(key)", "cid": "metadata-cid",
                "value": ["$type": "link.latr.bookmarks.metadata", "bookmarkUri": uri,
                          "subject": subject, "state": archived ? "archived" : "unread"]
            ],
            "preview": ["title": archived ? "Archived Article" : "Saved Article", "description": "Article excerpt",
                        "image": "https://publisher.example/image.jpg", "siteName": "Publisher", "author": "Writer"]
        ]
    }

    private func respond(_ body: [String: Any], status: Int = 200, headers: [String: String] = [:]) {
        do {
            let url = try #require(request.url)
            let response = try #require(HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: headers))
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: try JSONSerialization.data(withJSONObject: body))
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}
