# Services and API

The server runtime is Next.js Web plus the standalone Go AppView in `services/appview`. AppView owns public OAuth/DPoP admission, publication and reader projections, private drafts, analytics, integrations, and scheduling. The native Apple app is a client. The current runtime does not require separate Swift Gateway, indexing-worker, Operations, Postgres, or Redis deployments.

The public API identities remain `api.testing.thesocialwire.app` for Development and `api.thesocialwire.app` for Production. Hosted browser clients use their current origin, with root routing preserving backend paths. Source configuration targets Web and six Go services in one Vercel Services project; hosted consolidation acceptance is tracked separately from source configuration.

## Contract Sources

- [OpenAPI](https://tangled.org/samclemente.me/the-social-wire/blob/main/packages/spec/openapi.yaml)
- [Endpoint transport manifest](https://tangled.org/samclemente.me/the-social-wire/blob/main/packages/spec/endpoint-manifest.json)
- [Lexicon definitions](https://tangled.org/samclemente.me/the-social-wire/tree/main/packages/lexicons)
- [Go Bruno requests](https://tangled.org/samclemente.me/the-social-wire/tree/main/services/appview/bruno)

Use these owning sources for exact request and response fields. JSON queries and procedures expose their `app.thesocialwire.*` XRPC contracts; supported `/v1/*` adapters remain registered. Streaming, health, OAuth metadata, and internal maintenance retain HTTP transports. A schema's presence alone does not establish that a route is deployed.

## Reader Surface

| Surface | Purpose |
| --- | --- |
| `GET /v1/appview/bootstrap-stream` | Authenticated, unbuffered NDJSON initial reader load |
| `app.thesocialwire.publication.getSidebar` | Server-projected folders and publications |
| `app.thesocialwire.publication.refreshSidebar` | Refresh sidebar sources |
| `app.thesocialwire.publication.resolvePublication` | Resolve an Add Publication input |
| `app.thesocialwire.appview.getFeed`, `listEntries`, `getEntry` | Paginated feeds and flat entry detail |
| `app.thesocialwire.appview.getUnreadCounts` | Publication and scope unread totals |
| `app.thesocialwire.appview.getReadStateStatus` | Canonical PDS read-state projection status |
| `app.thesocialwire.appview.prepareReadState`, `confirmReadState` | Prepare and verify canonical read-state transitions |
| `app.thesocialwire.sync.getPreferences` | Authenticated preference envelope |

The public Add Publication HTTP adapter is `/v1/publications/resolve`. Do not restore the retired Web resolve BFF or Gateway publication write-through routes. User-authored repository writes go directly to the viewer PDS with OAuth and a PDS-bound DPoP proof.

## Authentication

Protected routes require an ATProto access token and request-bound DPoP proof. Admission verifies trusted subject-DID-to-issuer binding or supplemental JWKS verification and requires a usable `cnf.jkt` matching the DPoP key. Structural JWT acceptance remains disabled. Follow the current [runtime admission guidance](https://tangled.org/samclemente.me/the-social-wire/blob/main/docs/architecture/standalone-reader.md) and Go `internal/auth` implementation rather than inferring permissions from client metadata alone.

A proof is bound to its destination. Gateway-bound DPoP cannot be forwarded as a PDS or L@tr proof. The integrated proxy contracts use their dedicated upstream proof headers where supported. A first-write PDS nonce challenge followed by a successful retry is a normal DPoP handshake.

## Internal Jobs and Verification

Maintenance HTTP endpoints use server-only job or Cron credentials, distinct from viewer authentication. They are not client API routes. See [[Deployment-and-environments]] for hosting and the [runtime guide](https://tangled.org/samclemente.me/the-social-wire/blob/main/docs/architecture/standalone-reader.md) for exact job configuration.

Route changes require matching Bruno requests and Go-backed OpenAPI drift coverage. Validate Go behavior with `go test -vet=all -count=1 ./...` from `services/appview`; use [[Testing]] for the surrounding checks. Use disposable local data for integration work.

Related: [[Architecture]], [[Thin-AppView]], [[Lexicons]], [[Database]].
