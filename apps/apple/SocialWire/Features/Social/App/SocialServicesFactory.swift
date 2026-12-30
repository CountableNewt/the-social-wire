import ATProtoCore
import Feeds
import Foundation

/// Builds Quill's `AppServices` on top of Social Wire's single OAuth session.
///
/// Every request goes through `XRPCClient`'s social transport, which signs with the viewer's
/// DPoP-bound token, proxies App View and chat calls through the PDS with `atproto-proxy`,
/// checks the granted scopes before sending, and refuses to answer for a different account.
/// Services are therefore bound to one viewer DID and rebuilt when the account changes.
@MainActor
enum SocialServicesFactory {
    static let appViewService = "did:web:api.bsky.app#bsky_appview"
    static let chatService = "did:web:api.bsky.chat#bsky_chat"
    static let moderationService = "\(AppServices.requiredLabelerDID)#atproto_labeler"

    /// Select one provider per visible link. The timeline and thread can return their base posts immediately.
    nonisolated static func resolveExternalEmbed(
        _ embed: TimelineExternalEmbed,
        article: @Sendable (URL) async -> StandardSiteEmbedMetadata?,
        tangled: @Sendable (URL) async -> TangledStringEmbedMetadata?,
        event: @Sendable (URL) async -> AtmoRsvpEmbedMetadata?
    ) async -> TimelineExternalEmbed {
        guard embed.standardSite == nil, embed.tangledString == nil, embed.atmoRsvp == nil,
              WebTileReference.parse(embed.uri.absoluteString) == nil, embed.animatedGIFURL == nil,
              embed.uri.scheme?.lowercased() == "https" else { return embed }
        let url = embed.uri
        if TangledRepositoryCache.reference(url) != nil || ForgeDetailCache.reference(url) != nil ||
            ExternalMediaURL.youtubePlayer(url) != nil || ExternalMediaURL.streamplacePlaylist(url) != nil {
            return embed
        }
        let path = url.pathComponents
        let host = url.host?.lowercased()
        if TangledStringMetadataCache.reference(url) != nil {
            return embed.attachingTangledString(await tangled(url))
        }
        if host == "atmo.rsvp", path.count >= 5, path[1] == "p", path[3] == "e" {
            return embed.attachingAtmoRsvp(await event(url))
        }
        return embed.attachingStandardSite(await article(url))
    }

    /// `linkPreview` reads composer card metadata from the Social Wire AppView
    /// (`app.thesocialwire.publication.getLinkPreview`), bound to `viewerDID`.
    static func make(
        xrpc: XRPCClient,
        viewerDID: String,
        appViewService: String = SocialServicesFactory.appViewService,
        articleEmbed: @escaping StandardSiteMetadataModel.ArticleLookup,
        linkPreview: @escaping @Sendable (URL) async -> ComposerLinkPreviewMetadata?,
        webTileLookup: @escaping WebTileCache.TileLookup = { _ in nil },
        webTileResourceLookup: @escaping WebTileCache.ResourceLookup = { _, _ in throw URLError(.unsupportedURL) }
    ) -> AppServices {
        let did = viewerDID
        let pdsGet: @Sendable (String, [String: String]) async throws -> Data = { method, query in
            try await mapScopeErrors { try await xrpc.socialPDSGetData(method: method, query: query, expectedViewer: did) }
        }
        let pdsPost: @Sendable (String, Data) async throws -> Data = { method, body in
            try await mapScopeErrors { try await xrpc.socialPDSPostData(method: method, body: body, expectedViewer: did) }
        }
        let blobUpload: @Sendable (Data, String) async throws -> Data = { data, mimeType in
            try await mapScopeErrors { try await xrpc.socialUploadBlobData(data: data, mimeType: mimeType, expectedViewer: did) }
        }
        let subscribedLabelers = SubscribedLabelersStore(includesBluesky: true, additionalDIDs: []) {
            try await pdsGet("app.bsky.actor.getPreferences", [:])
        }
        let postManagement = PostManagementStore()
        let appViewGet: AppServices.AppViewRequest = { method, query in
            let labelers = (try? await subscribedLabelers.dids()) ?? []
            let data = try await mapScopeErrors {
                try await xrpc.socialServiceGetData(method: method, service: appViewService, query: query,
                                                    labelers: labelers, expectedViewer: did)
            }
            await postManagement.ingest(data)
            return data
        }
        let fetchPostsByURIs: AppServices.PostsByURIsRequest = { uris in
            let labelers = (try? await subscribedLabelers.dids()) ?? []
            let queryItems = uris.map { URLQueryItem(name: "uris", value: $0) }
            let data = try await mapScopeErrors {
                try await xrpc.socialServiceGetData(method: "app.bsky.feed.getPosts", service: appViewService,
                                                    queryItems: queryItems, labelers: labelers, expectedViewer: did)
            }
            await postManagement.ingest(data)
            return data
        }
        let appViewPost: AppServices.AppViewProcedure = { method, body in
            try await mapScopeErrors {
                try await xrpc.socialServicePostData(method: method, service: appViewService, body: body, expectedViewer: did)
            }
        }
        let articleCache = StandardSiteArticleCache(lookup: articleEmbed)
        let webTileCache = WebTileCache(lookupTile: webTileLookup, lookupResource: webTileResourceLookup)
        let standardSiteCache = StandardSiteMetadataCache(classify: { url in
            await StandardSiteMetadataModel.classify(articleURL: url, article: { try await articleCache.article(for: $0) }) { actor in
                try await appViewGet("app.bsky.actor.getProfile", ["actor": actor])
            }
        }) { collection, cursor in
            var query = ["repo": did, "collection": collection, "limit": "100"]
            if let cursor { query["cursor"] = cursor }
            return try await pdsGet("com.atproto.repo.listRecords", query)
        }
        let tangledStringCache = TangledStringMetadataCache()
        let atmoRsvpCache = AtmoRsvpMetadataCache(
            sessionDID: { did },
            follows: { actor, cursor in
                var query = ["actor": actor, "limit": "100"]
                if let cursor { query["cursor"] = cursor }
                return try await appViewGet("app.bsky.graph.getFollows", query)
            }
        )
        let records = SocialRecordWriter(did: did, procedure: pdsPost)
        let postThreadSource = ATProtoPostThreadSource { try await appViewGet("app.bsky.feed.getPostThread", $0) }

        return AppServices(
            timelineSource: ATProtoTimelineSource { try await appViewGet("app.bsky.feed.getTimeline", $0) },
            appViewRequest: appViewGet,
            appViewProcedure: appViewPost,
            chatRequest: { method, query in
                try await mapScopeErrors {
                    try await xrpc.socialServiceGetData(method: method, service: chatService, query: query, expectedViewer: did)
                }
            },
            chatProcedure: { method, body in
                try await mapScopeErrors {
                    try await xrpc.socialServicePostData(method: method, service: chatService, body: body, expectedViewer: did)
                }
            },
            currentAccountDID: { did },
            activeLabelerDIDs: { try await subscribedLabelers.dids() },
            updateLabelerConfiguration: { _, additionalDIDs in
                let dids = Array(Set(additionalDIDs.filter { $0 != AppServices.requiredLabelerDID })).sorted()
                guard dids.count <= 19, dids.allSatisfy({ $0.hasPrefix("did:") && !$0.contains(where: \.isWhitespace) }) else {
                    throw SocialWireError.badResponse("Choose Up To 19 Additional Labelers.")
                }
                let data = try await pdsGet("app.bsky.actor.getPreferences", [:])
                let root = try JSONSerialization.jsonObject(with: data) as? [String: Any]
                guard var preferences = root?["preferences"] as? [[String: Any]] else {
                    throw SocialWireError.badResponse("Couldn’t Load Shared Moderation Preferences.")
                }
                preferences.removeAll { $0["$type"] as? String == "app.bsky.actor.defs#labelersPref" }
                preferences.append(["$type": "app.bsky.actor.defs#labelersPref", "labelers": dids.map { ["did": $0] }])
                _ = try await pdsPost("app.bsky.actor.putPreferences", JSONSerialization.data(withJSONObject: ["preferences": preferences]))
                await subscribedLabelers.updateConfiguration(includesBluesky: true, additionalDIDs: [])
            },
            preferencesRequest: { try await pdsGet("app.bsky.actor.getPreferences", [:]) },
            preferencesUpdate: { body in _ = try await pdsPost("app.bsky.actor.putPreferences", body) },
            feedTimelineSource: { feed in
                ATProtoTimelineSource(feedURI: feed.uri.description) { try await appViewGet("app.bsky.feed.getFeed", $0) }
            },
            pinnedFeedsSource: ATProtoPinnedFeedsSource(
                preferencesRequest: { try await pdsGet("app.bsky.actor.getPreferences", [:]) },
                preferencesUpdate: { body in _ = try await pdsPost("app.bsky.actor.putPreferences", body) },
                feedRequest: { uri in try await appViewGet("app.bsky.feed.getFeedGenerator", ["feed": uri]) }
            ),
            postThreadSource: postThreadSource,
            postActionSource: MarkdownPostActionSource(
                sessionDID: { did },
                procedure: pdsPost,
                blobUpload: blobUpload
            ),
            currentProfile: CurrentProfileModel {
                let data = try await appViewGet("app.bsky.actor.getProfile", ["actor": did])
                let object = try JSONSerialization.jsonObject(with: data) as? [String: Any]
                guard let value = object?["avatar"] as? String, let url = URL(string: value) else { return nil }
                let (avatarData, response) = try await URLSession.shared.data(from: url)
                guard let http = response as? HTTPURLResponse, 200..<300 ~= http.statusCode else { return nil }
                return avatarData
            },
            accountBadgeProfiles: AccountBadgeProfileStore(
                profileLoader: { try await appViewGet("app.bsky.actor.getProfile", ["actor": $0]) },
                labelerLoader: { try await appViewGet("app.bsky.labeler.getServices", ["dids": $0, "detailed": "true"]) }
            ),
            updateFollow: { actorDID, existingRecordURI in
                try await records.toggle(
                    collection: "app.bsky.graph.follow",
                    existingRecordURI: existingRecordURI,
                    record: ["subject": actorDID]
                )
            },
            resolveExternalEmbed: { embed in
                await resolveExternalEmbed(embed, article: { await standardSiteCache.metadata(for: $0) },
                                          tangled: { await tangledStringCache.metadata(for: $0) },
                                          event: { await atmoRsvpCache.metadata(for: $0) })
            },
            resolveLinkPreview: { url in
                guard let metadata = await linkPreview(url) else { return nil }
                return await ComposerLinkPreviewResolver.resolve(url, metadata: metadata)
            },
            updatePublicationSubscription: { publicationURI, existingRecordURI in
                let uri = try await records.toggle(
                    collection: "site.standard.graph.subscription",
                    existingRecordURI: existingRecordURI,
                    record: ["publication": publicationURI]
                )
                await standardSiteCache.updateSubscription(publicationURI: publicationURI, recordURI: uri)
                return uri
            },
            updateDocumentRecommend: { documentURI, existingRecordURI in
                let uri = try await records.toggle(
                    collection: "site.standard.graph.recommend",
                    existingRecordURI: existingRecordURI,
                    record: ["document": documentURI]
                )
                await standardSiteCache.updateRecommend(documentURI: documentURI, recordURI: uri)
                return uri
            },
            updateEventRsvp: { eventURI, eventCID, status, existingRkey in
                let rkey = try await records.rsvp(eventURI: eventURI, eventCID: eventCID, status: status, existingRkey: existingRkey)
                if let changed = rkey ?? existingRkey {
                    await atmoRsvpCache.notifyUpdate(uri: "at://\(did)/community.lexicon.calendar.rsvp/\(changed)")
                }
                await atmoRsvpCache.update(eventURI: eventURI, status: status, rkey: rkey)
                return rkey
            },
            postManagement: postManagement,
            postPDSRequest: pdsGet,
            postPDSProcedure: pdsPost,
            moderationProcedure: { method, body in
                try await mapScopeErrors {
                    try await xrpc.socialServicePostData(method: method, service: moderationService, body: body, expectedViewer: did)
                }
            },
            resolveStandardSiteArticle: { url in try? await articleCache.article(for: url) },
            resolveWebTile: { ref in await webTileCache.metadata(for: ref) },
            loadWebTileResource: { did, cid in await webTileCache.resource(did: did, cid: cid) },
            resolveAtmoRsvpDetails: { url in await atmoRsvpCache.enrichedMetadata(for: url) },
            resolveQuotedPost: { link in
                let actorDID: String
                if link.actor.hasPrefix("did:") {
                    actorDID = link.actor
                } else {
                    guard let data = try? await appViewGet("com.atproto.identity.resolveHandle", ["handle": link.actor]),
                          let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                          let resolvedDID = object["did"] as? String,
                          resolvedDID.hasPrefix("did:") else {
                        return nil
                    }
                    actorDID = resolvedDID
                }
                guard let uri = try? ATProtoCore.ATURI("at://\(actorDID)/app.bsky.feed.post/\(link.rkey)") else {
                    return nil
                }
                guard let data = try? await appViewGet("app.bsky.feed.getPostThread", [
                    "uri": uri.description,
                    "depth": "0",
                    "parentHeight": "0",
                ]) else {
                    return nil
                }
                if let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                   let thread = root["thread"] as? [String: Any],
                   let post = thread["post"] as? [String: Any],
                   let viewer = post["viewer"] as? [String: Any],
                   viewer["embeddingDisabled"] as? Bool == true {
                    return nil
                }
                let singlePostSource = ATProtoPostThreadSource { _ in data }
                guard let thread = try? await singlePostSource.thread(uri: uri),
                      let post = thread.entries.first(where: \.isFocused)?.post,
                      post.uri == uri.description else {
                    return nil
                }
                return post
            },
            fetchPostsByURIs: fetchPostsByURIs
        )
    }

    /// Quill shows a "Sign In Again" recovery when a request needs scopes the token lacks.
    /// `XRPCClient` reports both a local scope preflight failure and a PDS 403 as
    /// `SocialWireError.badResponse`, so surface those as Quill's authorization error.
    private static func mapScopeErrors(_ operation: () async throws -> Data) async throws -> Data {
        do {
            return try await operation()
        } catch SocialWireError.badResponse(let message)
            where message.contains("Permissions") || message.contains("HTTP 403") {
            throw TimelineRequestError.authorizationRequired
        }
    }
}
