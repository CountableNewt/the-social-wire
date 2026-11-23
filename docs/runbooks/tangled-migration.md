# Tangled source, issues and CI migration

The canonical repository is `https://tangled.org/samclemente.me/the-social-wire` (repository DID `did:plc:akmh2xiv3o33rhjl6v3iyn6n`), hosted on `knot1.tangled.sh`, with spindle `spindle.tangled.network`. `origin` fetches Tangled and pushes by SSH; `github` retains `CountableNewt/the-social-wire` for historical links and recovery. Existing Tangled-only branches are retained. Fast-forwarding Git refs does not import issue records or prove pipeline acceptance.

The user selected direct Vercel deployment from the application repository. Tangled makes repository secrets available to workflows from its own branches; push access must therefore be treated as deployment-secret access. Fork and patch workflows receive no secrets under Tangled's untrusted-run policy. Do not add database tokens, Blob tokens or data encryption keys to CI. Runtime configuration stays in Vercel. Use separate project-scoped Vercel deployment tokens, and never print their values.

## Release policy

Only `dev` and `main` may deploy, after exact-commit Go, backend image and Web checks succeed. Production also requires the current Development patch-parity guard. PR verification alone does not authorize deployment. Generic preview branches remain disabled pending isolated resources.

The current hosted topology still has two projects, `the-social-wire-web` and `the-social-wire-appview`. The deployment workflow now explicitly targets the retained Web project with root Services configuration, combining the authorized #992 and #994 cutovers. Prepare that project's root and environment configuration and transfer maintenance ownership using `vercel-project-consolidation.md` before enabling deployment credentials. Do not run this workflow against the old `apps/web` project root. Keep prior deployments for rollback, and disable automatic GitHub builds before enabling a second release trigger. Retire the remaining GitHub integration only after the Tangled-origin deployment is accepted.

Imported tracking records are [Tangled #354](https://tangled.org/samclemente.me/the-social-wire/issues/354) (GitHub #992) and [Tangled #355](https://tangled.org/samclemente.me/the-social-wire/issues/355) (GitHub #994). Existing imported records use server-assigned numeric keys; reconcile the migration checkpoint before rerunning an import plan.

Turso databases, Blob stores, domains and encryption keys must be preserved. The combined topology cutover requires the documented maintenance handover, with no database import or initialization. L@tr provisioning is authorized: verify canonical bookmark APIs and preserve existing official-client credentials when adding Social Wire keys. Restore Delegated Accounts through `NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED=true` in branch-scoped Development first, then Production after acceptance; this is a build-time flag.

## Verification

Three Spindle workflows retain existing Linux verification: Go formatting/vet/tests, AppView packaged runtime/image checks, and Web coverage/spec/type/lint/build/image checks. The shared wrapper checks `TANGLED_SHA` against a clean checkout before and after commands, then emits commit/tree evidence. Deployment must read all expected workflow results from the selected spindle at that exact SHA and reject missing, failed, stale or mismatched results.

Apple CI/CD is outside this migration's current scope. The user will configure Xcode Cloud later. Do not configure Namespace or a local Mac runner, and do not claim native CI parity until Xcode Cloud is accepted.

## Issue preservation

The official Tangled Git importer excludes issues and pull requests. Export all GitHub issues and comments into a private snapshot, including open and closed states, state reasons, labels, assignees, milestones, dates and original URLs. Archive PR data separately; do not import PRs as ordinary issues. Preserve GitHub attachments until target accessibility has been checked.

`scripts/migrations/tangled-issues.mjs` plans deterministic ticket, label and comment records. Every imported body records its original author/date/URL; the native Tangled author is the migration account. Native assignee DIDs cannot be inferred from GitHub usernames. Unsupported milestone/history metadata remains in the snapshot and provenance, rather than being silently discarded.

The import requires authenticated owner access to the repository DID's knot and author attestations on the owner's PDS. Resolve the repository identity freshly before writing. Keep a private operation checkpoint with source hash, written payload hash, URI/CID and attribution stage. Re-read a ticket's current CID immediately before importing each comment. A written record with attribution pending must retry only the attestation, never create a duplicate ticket/comment.

Verify ticket/comment/label counts, final states and content hashes against the snapshot before closing the GitHub tracker. Publish a source-number-to-Tangled-URI crosswalk without credentials. Keep GitHub available for original links and attachment recovery; archiving or disabling issues must wait for acceptance.

## Recovery

Retain the pre-migration ref inventory, exported records and previous Vercel deployment IDs privately. Repointing a local Git remote is reversible. Do not delete GitHub or Tangled branches, tickets, storage resources or recovery artifacts during this migration. If direct deployment fails, leave the existing accepted Vercel deployment serving and report the failing exact commit; do not bypass verification or reinitialize databases.
