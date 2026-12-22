import Feeds
import Foundation
import Observation

/// One linked delegated account with its own OAuth session and request client.
@MainActor
@Observable
final class DelegatedAccount: Identifiable {
    nonisolated let record: DelegatedAccountRecord
    let auth: ATProtoOAuthService
    let xrpc: XRPCClient
    var profile: DelegatedAccountProfile?
    @ObservationIgnored private var restoration: Task<Void, Never>?

    nonisolated var id: String { record.did }
    var did: String { record.did }
    var isSignedIn: Bool { auth.session?.did == record.did }

    init(
        record: DelegatedAccountRecord,
        keychain: any OAuthSessionStoring,
        xrpcTransport: (@Sendable (URLRequest) async throws -> (Data, URLResponse))? = nil
    ) {
        self.record = record
        auth = ATProtoOAuthService(keychain: NamespacedOAuthSessionStore(base: keychain, namespace: record.slot))
        xrpc = XRPCClient(auth: auth, resolver: ATProtoResolver(), transport: xrpcTransport)
    }

    /// Publishes, replies, likes, and reposts as this account. Requests are pinned to its DID,
    /// so a later re-link of a different account under the same slot is refused.
    var postActionSource: MarkdownPostActionSource {
        let xrpc = xrpc
        let did = record.did
        return MarkdownPostActionSource(
            sessionDID: { did },
            procedure: { method, body in try await xrpc.socialPDSPostData(method: method, body: body, expectedViewer: did) },
            blobUpload: { data, mimeType in try await xrpc.socialUploadBlobData(data: data, mimeType: mimeType, expectedViewer: did) }
        )
    }

    func restoreSession() async {
        if let restoration { await restoration.value; return }
        guard !isSignedIn else { return }
        let task = Task { await auth.restoreSession() }
        restoration = task
        await task.value
        restoration = nil
    }

    func loadProfile() async {
        guard isSignedIn else { return }
        do {
            let data = try await xrpc.socialServiceGetData(
                method: "app.bsky.actor.getProfile", service: SocialServicesFactory.appViewService,
                query: ["actor": record.did], expectedViewer: record.did)
            profile = try JSONDecoder().decode(DelegatedAccountProfile.self, from: data)
        } catch {
            // Rows fall back to the DID; a failed profile read must not hide the account.
        }
    }

    func applySavedProfile(_ record: [String: JSONValue], pdsURL: URL) {
        guard let current = profile else { return }
        let avatar: URL? = if let cid = record["avatar"]?.object?["ref"]?.object?["$link"]?.string {
            {
                var components = URLComponents(url: pdsURL.appending(path: "xrpc/com.atproto.sync.getBlob"), resolvingAgainstBaseURL: false)
                components?.queryItems = [URLQueryItem(name: "did", value: current.did), URLQueryItem(name: "cid", value: cid)]
                return components?.url
            }()
        } else { nil }
        profile = DelegatedAccountProfile(
            did: current.did,
            handle: current.handle,
            displayName: record["displayName"]?.string,
            avatar: avatar
        )
    }
}
