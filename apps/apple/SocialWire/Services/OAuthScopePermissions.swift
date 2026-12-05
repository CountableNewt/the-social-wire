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

    static func grants(_ raw: String?, contain required: Set<String>) -> Bool {
        let tokens = Set((raw ?? "").split(whereSeparator: \.isWhitespace).map(String.init))
        return required.allSatisfy { wanted in
            if tokens.contains(wanted) { return true }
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

}
