# Lichen Documentation Publishing

Issue [#380](https://tangled.org/samclemente.me/the-social-wire/issues/380) tracks publishing acceptance.

| Publication | Public Source | Lichen Target |
| --- | --- | --- |
| Technical Wiki | Explicit pages in `docs/wiki/` | [Technical Wiki](https://lichen.wiki/@samclemente.me/the-social-wire) |
| User Guide | Explicit pages in `docs/user-guide/` | [User Guide](https://lichen.wiki/@samclemente.me/the-social-wire-user-guide) |

`docs/lichen-sources.json` is the shared CLI configuration and exact public allowlist. Page IDs and slugs are durable identities, independent of source paths. Preserve them on moves. Moving between wikis requires explicit reconciliation; no old note is deleted. `_Sidebar.md` maps to Lichen's special `_sidebar` navigation note. Runbooks, migration evidence and retired references are excluded.

## Automatic Publishing

`.tangled/workflows/publish-docs.yml` runs on `main` changes to either guide, the inventory, release pin, publishing script or workflow. It also supports operator-triggered runs. It does not publish from pull requests or Development. Development receives the same source first; the existing parity guard checks Production changes against current `dev`.

`scripts/ci/publish-docs.mjs` verifies the canonical repository, clean immutable checkout, default branch and current `main` tip. It verifies the shared publisher commit and SHA-256 source archive from `docs/lichen-publisher.json` before building. Tests, vet and build use the digest-pinned official Go container with no publishing credentials. The static CLI then runs with the encrypted state key and dedicated Git SSH identity. The CLI checks the current source tip again before each PDS write.

The canonical shared source is [samclemente.me/lichen-publish](https://tangled.org/samclemente.me/lichen-publish). Every consumer must pin a reviewed immutable release and archive digest; do not copy its publishing implementation into application repositories.

## Validation and Recovery Commands

```sh
node --test scripts/ci/check-public-docs.test.mjs scripts/ci/publish-docs.test.mjs
node scripts/ci/check-public-docs.mjs
bash scripts/check-wiki-links.sh docs/wiki
bash scripts/check-wiki-links.sh docs/user-guide
lichen-publish --validate --root . --config docs/lichen-sources.json
```

Offline checks make zero remote writes. `--validate` rewrites approved relative links and wikilinks to canonical Lichen URLs, preserving fragments. Unsupported assets and links to excluded files fail with diagnostics. Use reviewed Tangled source URLs for excluded material. Fragment existence and complete Markdown-extension support are not implied by source validation.

`lichen-publish HANDLE` signs in through OAuth. An explicit password selects password authentication; a supplied password is never stored. OAuth uses account/PDS and authorization-server discovery, PAR, PKCE, state/issuer checks and DPoP. The grant requests only `atproto` and create access to `wiki.lichen.note` and `wiki.lichen.noteRevision`. No broad fallback is used. Local session files require private directories (0700), private files (0600), and no symlinks.

The default `--dry-run` reads public remote state without authentication or writes. A reviewed local baseline can be adopted with `--adopt --state /private/durable/project.state.json`. In CI, use the encrypted remote store instead:

```sh
lichen-publish --publish --root . --config docs/lichen-sources.json \
  --state-remote git@tangled.org:samclemente.me/lichen-publish \
  --state-branch ci-state/social-wire --run-id OPERATOR_UNIQUE_ID \
  --source-commit FULL_MAIN_SHA --source-branch main --source-remote origin \
  --commit FULL_MAIN_SHA --message 'Reviewed documentation recovery'
```

Use the pinned binary, current reviewed source, correct SSH identity and injected state key. An operator may instead trigger the protected workflow at the current `main` revision. Never recover with an ad hoc PDS script.

## Durable State and Serialization

The `ci-state/social-wire` branch in the shared repository stores only AES-256-GCM ciphertext. Its payload contains the publishing journal, OAuth session and non-expiring lease. `LICHEN_STATE_KEY` is a base64-encoded 32-byte secret stored only in Tangled secrets and protected operator recovery storage. Plaintext tokens and the key never enter Git.

Acquisition, every checkpoint and release use an exact Git ref compare-and-swap and remote readback. Overlapping runs fail to acquire the lease. Before a page mutation, its fixed note/revision IDs, timestamp, intended content hash and observed head are durably encrypted and pushed. Refreshed OAuth tokens are checkpointed before a retry can send another authenticated request. A failed or uncertain checkpoint stops publishing and retains the lease.

After an interrupted run, inspect the pipeline, current state ref and pending operation before taking over. `--recover-state-commit FULL_STATE_SHA` explicitly reclaims exactly the observed lease while preserving the journal. There is no automatic stale timeout. Never force-reset the state branch, discard pending operations, or generate new revision IDs after an uncertain PDS response.

The operator bootstraps once with `--bootstrap-state --import-session /private/session.json`, then `--adopt` against the same remote-state flags after reviewing existing pages. Bootstrap is never automatic in CI. The existing technical Home identity and new user-guide Home identity are explicitly recorded in the source manifest; preserve both histories.

## Credentials and Rotation

Tangled repository secrets for `samclemente.me/the-social-wire`:

- `LICHEN_STATE_KEY`: encryption key for the durable session/journal.
- `LICHEN_GIT_SSH_KEY`: dedicated approved account SSH key for state-branch writes.

The reviewed Tangled host key is pinned in the publisher configuration. Runtime key files are private and removed after the run. Neither secret is passed into publisher tests or builds. Tangled withholds secrets from untrusted fork/patch runs; repository push access remains secret access. The publishing script additionally refuses PR, fork and non-main contexts. See [Tangled secrets](https://tangled.org/docs/spindles/secrets/).

The owner approved a dedicated key on the owner account for this integration. Tangled keys are account-wide; this is broader than a repo-scoped bot. Prefer a dedicated contributor identity and restricted collaborator account when available. The current OAuth grant is scoped to Lichen record creation, but the publishing identity must remain a contributor to both target wikis.

Stop publishers before changing session or encryption state. To rotate the SSH key, register the replacement, update the secret, verify a run, then revoke the old key. To rotate the state key or OAuth grant, retain the latest encrypted state, reauthorize/re-encrypt it through an explicit reviewed bootstrap/recovery procedure, update the secret, verify a run, then revoke the old grant/key. Keep recovery material private and out of artifacts. Revoke compromised credentials immediately and inspect PDS records plus Lichen history.

Do not run acceptance and Production copies of the same rotating OAuth session concurrently. Production owns the session after bootstrap; use a separate OAuth login for future independent tests.

## Conflict and Rollback Policy

No pruning, deletion, history replacement, or silent manual-edit overwrite is supported. Existing remote heads must match the journal. First-run mismatches require explicit reviewed adoption. Removed mappings, changed targets or changed slugs fail for reconciliation rather than removing remote notes.

Lichen's `getNote` supplies reconstructed content and the accepted head. The CLI writes full-text revisions parented to that head and confirms the accepted resulting revision/content. PDS success alone does not mean publication succeeded. Lichen atomically rejects off-head full-text revisions; a rejected record may remain on the PDS. An unchanged rerun creates no notes or revisions.

On conflict, stop and reconcile the source with the current remote edit. Preserve the history and baseline intentionally. Rollback publishes a reviewed corrective revision through the same checks; it does not replace history. Summaries report counts and note/revision identifiers without tokens or private keys.

## Acceptance Evidence

The disposable [Publisher Test wiki](https://lichen.wiki/@samclemente.me/social-wire-publisher-test) verified OAuth consent and saved-session reuse, first publish, zero-write unchanged reruns, one revision for one source edit, and safe refusal after a browser edit. Content and history were checked in Lichen. Separate CLI runs also restored encrypted Git state, created a page, and reported an unchanged rerun. Deterministic tests cover checkpoint failures, refresh persistence, overlapping leases, source movement, partial retries, link rewriting and permission failures.

Hosted pipeline and first Production publication evidence belongs in #380. Local checks alone do not establish successful hosted activation.
