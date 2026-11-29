# Thin AppView

The Social Wire's Go AppView serves publication and reader projections while preserving the PDS as the authority for user-authored protocol records. It also owns the public OAuth/DPoP edge, private drafts, analytics, integrations, and embedded scheduling. It is separate from the Bluesky public App View.

The current source is `services/appview/cmd` and `services/appview/internal`. Web and Apple clients consume its existing API domains; they do not each implement publication discovery, RSS parsing, or projection rules. Retired Swift backends and the global firehose are not required by this runtime.

## Reader Load

Initial signed-in reader load uses authenticated `GET /v1/appview/bootstrap-stream`. The Go service emits NDJSON progressively without buffering:

- Sidebar priority and folder/publication slices
- Sparse unread counts
- First-unread publication selection
- The first entries page
- A final completion event

Clients can paint persisted cache while the stream refreshes. They seed the first page from the stream rather than immediately invalidating it and creating another fetch waterfall. Sparse unread counts require replacement semantics for the returned publication scope: an omitted publication has zero unread entries in that snapshot.

Subsequent JSON operations use the reader and publication contracts in [[Service-API]]. Entry detail is a flat object. Source identity, canonical URL deduplication, publication aliases, and first-page cursor boundaries must survive changes to the projection.

## Read State and Consistency

Canonical public read/unread state uses `app.thesocialwire.readState` plus referenced `app.thesocialwire.readStateChunk` records. Clients write viewer-owned records directly to the PDS. AppView's prepare/confirm/status methods coordinate and verify the projection; complete referenced roots and CIDs must validate before activation. Do not treat an unavailable or unverified projection as a valid unread count snapshot.

The client keeps immediate local UI state while canonical writes and projection confirmation complete. Sidebar badges reconcile the server baseline with the client's current state. Publication aliases and scopes must use the same normalization rules across clients.

Legacy explicit read-mark and scoped mark-all-read routes remain registered, but their existence does not replace the canonical manifest/chunk contract. Follow current client and Go implementations when changing read-state behavior. The [recovery runbook](https://tangled.org/samclemente.me/the-social-wire/blob/main/docs/runbooks/operations/pds-read-state-projection-recovery.md) describes canonical projection recovery.

## Sources and Storage

Publication resolution covers standard.site publications/documents and compatible legacy entries. RSS ingestion is scoped to subscriptions and discovery. Go maintenance performs bounded discovery, RSS polling, history, retention, and recovery work with durable leases; there is no requirement to restore global Jetstream ingestion.

Hosted source configuration selects Turso and private encrypted attachment storage. Local SQLite and portable Docker remain supported. Remote serving verifies schema readiness rather than migrating a shared store at startup. See [[Database]] and [[Deployment-and-environments]].

The [current runtime guide](https://tangled.org/samclemente.me/the-social-wire/blob/main/docs/architecture/standalone-reader.md) owns operational configuration. Hosted acceptance and infrastructure retirement require environment evidence; a source change alone does not establish either.

Related: [[Architecture]], [[Service-API]], [[Lexicons]], [[Web-app]], [[Apple-client]].
