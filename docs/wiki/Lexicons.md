# Lexicons

The canonical schema files live under [packages/lexicons](https://tangled.org/samclemente.me/the-social-wire/tree/main/packages/lexicons), at paths derived from each NSID. Repository records describe portable user data; query and procedure schemas describe service methods. They are different contracts even when both use an `app.thesocialwire` namespace.

## Repository Records

| Collection | Purpose |
| --- | --- |
| `app.thesocialwire.folder` | Publication folders |
| `app.thesocialwire.publicationPrefs` | Publication organization and display preferences |
| `app.thesocialwire.preferences` | Non-secret account preferences |
| `app.thesocialwire.readState` | Canonical public read/unread manifest at key `self` |
| `app.thesocialwire.readStateChunk` | Immutable chunks referenced by that manifest |
| `app.skyreader.feed.subscription` | RSS/Atom subscriptions |
| `community.lexicon.bookmarks.bookmark` | Canonical bookmarked subject, timestamp, and tags |
| `link.latr.bookmarks.metadata` | L@tr archive, note, and last-opened metadata |

The read-state schemas support versioned manifests and CID-linked chunks. AppView verifies complete referenced roots before activating a projection. See the record schemas and `services/appview/internal/readstate` for version-specific limits and validation. The former per-entry `entryReadState` record design is not the current write contract.

Current L@tr writes use community bookmarks and `link.latr.bookmarks.metadata`. Older `link.latr.saved.*` and `com.latr.saved.*` collections remain migration inputs rather than new-write targets. The clients also interoperate with externally owned `site.standard.document`, `site.standard.publication`, `site.standard.graph.subscription`, and backward-compatible `site.standard.entry` records. `com.standard.*` is not a registered alias for those collections.

## OAuth Permissions

The Web permission catalog is implemented in [atprotoOAuthScopes.ts](https://tangled.org/samclemente.me/the-social-wire/blob/main/apps/web/src/lib/atprotoOAuthScopes.ts) and must remain consistent with the public client metadata. Canonical read-state writes request create/update access to `app.thesocialwire.readState` and create/update/delete access to `app.thesocialwire.readStateChunk`. Other features request their specific repository and RPC permissions; token refresh cannot widen an existing grant.

Use the current catalog and client implementation when changing permissions. Do not revive obsolete collection grants based on older documentation.

## Service Methods

The reader, publication, sync, draft, and other service query/procedure schemas define request and response contracts. The [endpoint manifest](https://tangled.org/samclemente.me/the-social-wire/blob/main/packages/spec/endpoint-manifest.json) classifies their transports; [[Service-API]] describes the current runtime boundary. Keep schemas, OpenAPI, Bruno requests, and implementation tests in parity. A historical schema is not evidence of an active backend route.

ATProto repository records are public by default. Folder names, preferences, subscriptions, bookmarks, and reading records must not contain credentials or private draft content. Private unpublished state remains server-side; see [[Database]] and [Account Settings and Privacy](../user-guide/Account-settings-and-privacy.md).
