# `@samclemente/social-wire-spec` — The Social Wire OpenAPI spec

OpenAPI compatibility contract and transport manifest for the standalone Go backend in `services/appview`. Lexicon-defined service XRPC schemas live under `packages/lexicons/app/thesocialwire/`.

[`openapi.yaml`](./openapi.yaml) uses OpenAPI 3.1. [`endpoint-manifest.json`](./endpoint-manifest.json) classifies every documented operation and Next.js BFF surface. `xrpc-migration` entries name the exact Lexicon NSID; operational, metadata, streaming, media, ATProto-repository, foreign-service, and vendor-owned HTTP endpoints remain explicitly classified outside XRPC.

## Install

From npm (also browsable on [npmx](https://npmx.dev/package/@samclemente/social-wire-spec)):

```bash
npm install @samclemente/social-wire-spec
# or: bun add / pnpm add / yarn add
```

From [ATPkgs](https://atpkgs.easrng.net/), the AT Protocol package registry:

```bash
npx atpkgs add @samclemente.me/social-wire-spec
```

ATPkgs adds the dependency as `@samclemente.me/social-wire-spec` (an npm alias backed by its registry), so
import from that name when installing this way.

```ts
import manifest from "@samclemente/social-wire-spec/endpoint-manifest.json" with { type: "json" };
// The OpenAPI document is at "@samclemente/social-wire-spec/openapi.yaml".
```

The package version tracks the OpenAPI `info.version`.

## Purpose

Documents the Go edge's health, OAuth metadata, sync cache, publication sidebar, reader bootstrap/feed/read-state, analytics, drafts, scheduling and integrated L@tr/Semble routes. User-authored PDS records remain authoritative; local SQLite holds derived projections and private service state.

Manual requests live under `services/appview/bruno/`, including the former Gateway requests and post-ingestion verification requests. Operations Web and its control-plane API are retired.

## Server URLs

Production uses `api.thesocialwire.app`; Development uses `api.testing.thesocialwire.app`. Local backend development normally uses port 8081.

## Drift check

```bash
cd packages/spec
bun test
```

Checks documented methods and paths against Go registrations in both directions, including literal registrations, constant prefixes, string loops and the reader compatibility/XRPC route table. Unknown registration expressions fail closed. The endpoint manifest must classify every OpenAPI operation exactly once.

CI runs these contracts as part of Web verification. Native consumers remain covered by the Apple job.

## Related

- [AppView service](../../services/appview/)

## Versioning

Releases follow [Semantic Versioning](https://semver.org/) and are recorded in
[CHANGELOG.md](./CHANGELOG.md). Each release is tagged `spec-vX.Y.Z` on
[Tangled](https://tangled.org/samclemente.me/the-social-wire/tags) and published to npm as
`@samclemente/social-wire-spec` and to ATPkgs as `@samclemente.me/social-wire-spec`:

```bash
cd packages/spec
npm publish        # prepack builds dist/
npx atpkgs publish
git tag -a spec-vX.Y.Z -m "@samclemente/social-wire-spec X.Y.Z" && git push origin spec-vX.Y.Z
```

## License

MIT © [Sam Clemente](https://samclemente.me). See [LICENSE](./LICENSE).
