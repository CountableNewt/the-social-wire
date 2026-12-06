# `@samclemente/social-wire-read-state`

Portable feed read state for AT Protocol readers, extracted from
[The Social Wire](https://thesocialwire.app). Read marks live on the user's own PDS
(or in a private ATProto space) instead of in an app's database, so any client can
show the same unread state.

It provides:

- **v2 manifests and chunks**: compact, CID-addressed read-state records with
  validation, projection and garbage collection of superseded chunks.
- **Offline outbox**: durable, ordered read/unread intents (in-memory or IndexedDB)
  with a cross-tab browser lock, replayed against the PDS with compare-and-swap.
- **Private-space journals**: packing, validation, loading and repository helpers for
  read state stored in ATProto personal spaces.
- **Migration** from the legacy per-entry records to v2.

## Install

From npm (also browsable on [npmx](https://npmx.dev/package/@samclemente/social-wire-read-state)):

```bash
npm install @samclemente/social-wire-read-state
# or: bun add / pnpm add / yarn add
```

From [ATPkgs](https://atpkgs.easrng.net/), the AT Protocol package registry:

```bash
npx atpkgs add @samclemente.me/social-wire-read-state
```

ATPkgs adds the dependency as `@samclemente.me/social-wire-read-state` (an npm alias backed by its registry), so
import from that name when installing this way.

## Usage

```ts
import {
  MANIFEST_COLLECTION,
  CHUNK_COLLECTION,
  V2ReadStateOutbox,
  IndexedDBReadStateOutbox,
  ReadStateError,
} from "@samclemente/social-wire-read-state";
```

The record schemas are published separately in
[`@samclemente/social-wire-lexicons`](../lexicons) (`app.thesocialwire.readState.*`).
The package ships ESM with TypeScript declarations and depends only on
`@atproto/lex-cbor`; IndexedDB helpers need a browser (or `fake-indexeddb` in tests).

## Versioning

Releases follow [Semantic Versioning](https://semver.org/) and are recorded in
[CHANGELOG.md](./CHANGELOG.md). Each release is tagged `read-state-vX.Y.Z` on
[Tangled](https://tangled.org/samclemente.me/the-social-wire/tags) and published to npm as
`@samclemente/social-wire-read-state` and to ATPkgs as `@samclemente.me/social-wire-read-state`:

```bash
cd packages/read-state
npm publish        # prepack builds dist/
npx atpkgs publish
git tag -a read-state-vX.Y.Z -m "@samclemente/social-wire-read-state X.Y.Z" && git push origin read-state-vX.Y.Z
```

## License

MIT © [Sam Clemente](https://samclemente.me). See [LICENSE](./LICENSE).
