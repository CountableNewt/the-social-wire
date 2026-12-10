import Foundation

/// Recognize exact grants and bounded, published bundle permissions without opening consent.
enum OAuthScopePermissions {
    /// Each operation in an atomic batch needs its own collection/action grant.
    static func applyWritesScopes(_ body: Data) throws -> Set<String> {
        guard let envelope = try JSONSerialization.jsonObject(with: body) as? [String: Any],
              let writes = envelope["writes"] as? [[String: Any]] else {
            throw SocialWireError.badResponse("Invalid Post Write Batch.")
        }
        return try Set(writes.map { write in
            guard let collection = write["collection"] as? String, !collection.isEmpty,
                  let type = write["$type"] as? String,
                  let action = type.split(separator: "#").last,
                  ["create", "update", "delete"].contains(String(action)),
                  type == "com.atproto.repo.applyWrites#\(action)" else {
                throw SocialWireError.badResponse("Invalid Post Write Batch.")
            }
            return "repo:\(collection)?action=\(action)"
        })
    }

    static func grants(_ raw: String?, contain required: Set<String>, actorDID: String? = nil) -> Bool {
        let tokens = Set((raw ?? "").split(whereSeparator: \.isWhitespace).map(String.init))
        return required.allSatisfy { wanted in
            if tokens.contains(wanted) { return true }
            if [PersonalSpaceClient.scope, PersonalSpaceClient.schedulingScope, PersonalSpaceClient.migrationScope, PersonalSpaceClient.podcastScope].contains(wanted) {
                return coversPersonalSpace(tokens, required: wanted, actorDID: actorDID)
            }
            // These published include bundles authorize the corresponding record families.
            if wanted == "repo:app.bsky.feed.post?action=create", tokens.contains("include:app.bsky.authCreatePosts?aud=did:web:api.bsky.app%23bsky_appview") { return true }

            if wanted.hasPrefix("blob:"), tokens.contains("blob:*/*") { return true }
            if wanted.hasPrefix("blob:"), let slash = wanted.firstIndex(of: "/"), tokens.contains(String(wanted[..<slash]) + "/*") { return true }
            if wanted.hasPrefix("rpc:"), let query = wanted.firstIndex(of: "?"), tokens.contains(String(wanted[..<query]) + "?aud=*") { return true }
            guard wanted.hasPrefix("repo:"), let query = wanted.firstIndex(of: "?") else { return false }
            let prefix = String(wanted[..<query]) + "?"
            let needed = Set(wanted[wanted.index(after: query)...].split(separator: "&").map(String.init))
            guard needed.allSatisfy({ $0.hasPrefix("action=") }) else { return false }
            let mutationActions: Set<String> = ["action=create", "action=update", "action=delete"]
            if !needed.isEmpty, needed.isSubset(of: mutationActions) {
                if ["repo:site.standard.graph.subscription?", "repo:site.standard.graph.recommend?"].contains(prefix),
                   tokens.contains("include:site.standard.authSocial") { return true }
                if prefix == "repo:link.latr.bookmarks.metadata?",
                   tokens.contains("include:link.latr.authFull") { return true }
            }
            var allowed: Set<String> = []
            for token in tokens where token.hasPrefix(prefix) {
                let parameters = token.dropFirst(prefix.count).split(separator: "&").map(String.init)
                if !parameters.isEmpty, parameters.allSatisfy({ $0.hasPrefix("action=") }) { allowed.formUnion(parameters) }
            }
            return needed.isSubset(of: allowed)
        }
    }

    // A PDS can spell out the default actions and materialize the Space type's
    // declared collections or its self authority when issuing a token.
    private static func coversPersonalSpace(_ tokens: Set<String>, required: String, actorDID: String?) -> Bool {
        let explicitCollections = required != PersonalSpaceClient.scope
        let needed: Set<String>
        switch required {
        case PersonalSpaceClient.schedulingScope: needed = PersonalSpaceClient.schedulingCollections
        case PersonalSpaceClient.migrationScope: needed = PersonalSpaceClient.migrationCollectionsExplicit
        case PersonalSpaceClient.podcastScope: needed = PersonalSpaceClient.podcastCollections
        default: needed = PersonalSpaceClient.declaredCollections.subtracting(PersonalSpaceClient.schedulingCollections.union(PersonalSpaceClient.migrationCollectionsExplicit).union(PersonalSpaceClient.podcastCollections))
        }
        let actions: Set<String> = ["read", "create", "update", "delete"]
        var covered: [String: Set<String>] = [:]
        var canCreate = false
        for token in tokens {
            let pieces = token.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false)
            guard pieces.first == "space:app.thesocialwire.personal" else { continue }
            var query = URLComponents()
            if pieces.count == 2 {
                // Parsing a URL avoids assigning malformed percent escapes to URLComponents.
                guard let parsed = URLComponents(string: "https://scope.invalid/?" + pieces[1]) else { continue }
                query = parsed
            }
            let items = query.queryItems ?? []
            guard query.fragment == nil, items.allSatisfy({ ["authority", "skey", "action", "collection", "manage"].contains($0.name) && $0.value?.isEmpty == false }) else { continue }
            func values(_ name: String) -> [String] { items.filter { $0.name == name }.compactMap(\.value) }
            let authority = values("authority"), keys = values("skey")
            guard authority.isEmpty || authority == ["self"] || (actorDID.map { authority == [$0] } ?? false),
                  keys.isEmpty || keys == ["*"] || keys == ["self"] else { continue }
            let operations = Set(values("action")), manage = Set(values("manage"))
            guard operations.isSubset(of: actions.union(["read_self"])), manage.isSubset(of: ["create", "update", "delete"]) else { continue }
            canCreate = canCreate || manage.contains("create")
            let selected = Set(values("collection"))
            // A bare grant cannot prove a prior token materialized the scheduling collections.
            let targets = selected.contains("*") || (selected.isEmpty && !explicitCollections) ? needed : selected
            for action in operations.isEmpty ? actions : operations {
                covered[action, default: []].formUnion(action == "read" ? needed : targets)
            }
        }
        return (explicitCollections || canCreate) && actions.allSatisfy { needed.isSubset(of: covered[$0] ?? []) }
    }
}
