# Historical Tangled source, issues and CI migration

[CountableNewt/the-social-wire](https://github.com/CountableNewt/the-social-wire) on GitHub is the canonical repository. Use `origin` for GitHub, open pull requests against `dev`, and use GitHub Actions for releases. The `tangled` remote is for historical reference only.

The following notes describe the retired migration and deployment process. They are retained for audit purposes. The former Tangled repository was `https://tangled.org/samclemente.me/the-social-wire` (repository DID `did:plc:akmh2xiv3o33rhjl6v3iyn6n`), hosted on `knot1.tangled.sh` with spindle `spindle.tangled.network`.

The user selected direct Vercel deployment from the application repository. Tangled makes repository secrets available to workflows from its own branches; push access must therefore be treated as deployment-secret access. Fork and patch workflows receive no secrets under Tangled's untrusted-run policy. Do not add database tokens, Blob tokens or data encryption keys to CI. Runtime configuration stays in Vercel. Use a dedicated Vercel deployment token with the narrowest available scope, and never print its value.

## Release policy

A push to `dev` automatically deploys the Development preview. A push to `main` automatically deploys to Production. On either branch the release workflow builds while Go, the AppView image and Web run their checks. Before submitting the build to Vercel it requires all three checks to have passed in the same Tangled push pipeline for the same repository, branch and commit. For Production the release compares the entire push, from its previous main commit through its new head, against current Development. The workflow checks the branch head again before assigning domains. Pull requests and other branches run no deployment.

To retry a release after the checks pass, open **Pipelines → Run workflow**, choose the protected branch and select only `deploy.yml`. Set `VERIFICATION_PIPELINE_ID` to the completed verification pipeline for the current branch head. For Production, select the original push pipeline when the branches have separate commit histories. A manual verification without a push base requires the release commit to be an ancestor of Development. The receipt identifies both the release and verification pipelines. Schema initialization and pilot workflows still require their separate manual triggers.

The cutover starts from two projects, `the-social-wire-web` and `the-social-wire-appview`; current hosted acceptance is recorded in the linked issues below. The deployment workflow explicitly targets the retained Web project with root Services configuration, combining the authorized #992 and #994 cutovers. Prepare that project's root and environment configuration and transfer maintenance ownership using `vercel-project-consolidation.md` before releasing. Do not run this workflow against the old `apps/web` project root. Keep prior deployments for rollback, and keep automatic GitHub builds disabled.

Vercel's generic Tangled Git metadata does not select branch-scoped Preview variables. The owner approved the legacy `githubDeployment=1` and `githubCommitRef=dev` markers solely for Development branch selection. Actual source files, commit provenance, verification and deployment remain Tangled; no GitHub source fetch or mirror is used. The disabled GitHub project link may remain for this compatibility path. Production uses its explicit Production target. Do not move Development runtime credentials into unscoped Preview variables or CI. A READY build must also have the required runtime variable names attached and pass readiness before any alias handover.

Vercel automatically assigns domains bound to `dev` before smoke checks, even with project `autoAssignCustomDomains=false`. Both stable Development domains therefore use the frozen, existing `chore/remove-editorial-feeds` compatibility branch binding. That branch is outside the deployment allowlist and must never deploy. This binding selects no source or runtime variables; candidate metadata still selects `dev`. The release guard verifies these domain bindings before building and again before manually assigning aliases after successful smoke checks. Do not clear the bindings to `null`, which would make the testing domains Production defaults. Vercel validates branch bindings against the disabled historical GitHub link; preserve that existing branch without mirroring source.

The NixOS runner uses the pinned Vercel 65.16.0 JavaScript support entry point, avoiding the native binary's FHS loader requirement. Its credential-free version preflight must pass. Protected HTTP smoke checks use the owner-approved persistent Deployment Protection automation bypass; keep its value out of logs and artifacts.

Imported tracking records are [Tangled #354](https://tangled.org/samclemente.me/the-social-wire/issues/354) (GitHub #992) and [Tangled #355](https://tangled.org/samclemente.me/the-social-wire/issues/355) (GitHub #994). Existing imported records use server-assigned numeric keys; reconcile the migration checkpoint before rerunning an import plan.

The [issue crosswalk](../migrations/github-to-tangled-issues.json) maps all 355 original issue numbers to their actual Tangled record URIs and browser URLs. It contains public identifiers only; private snapshots and verification receipts remain outside Git. The verified snapshot covered 731 comments and 17 labels; the two later GitHub comments on #994 were separately preserved with original author, date and URL.

Turso databases, Blob stores, domains and encryption keys must be preserved. The combined topology cutover requires the documented maintenance handover, with no database import or initialization. L@tr provisioning is authorized: verify canonical bookmark APIs and preserve existing official-client credentials when adding Social Wire keys. Verify Delegated Accounts in Development before Production.

## Verification

### Automatic release schema migration

Every protected push to `dev` or `main` checks its schema before the new release serves. After all verification shards pass, the release builds the revision's schema fingerprint (`services/appview/cmd/schema-digest`, run in a read-only `golang` container) and reads the environment's applied fingerprint from public `GET /schemaz`. Equal fingerprints skip migration with no Vercel or schedule calls. Otherwise `scripts/ci/release-schema.mjs` snapshots the stable aliases and maintenance dispatcher, pauses and drains maintenance for 300 seconds, deploys the alias-free protected `cmd/schema-initialize` task bound to that environment's retained databases, sends one preflight and one initialize request, verifies that the recorded fingerprint matches, deletes the task and restores the dispatcher's prior state in `finally`. Production first requires `https://api.testing.thesocialwire.app/schemaz` to report the identical fingerprint, so a schema always reaches Development first. Any failed guard stops the release and leaves the previous release serving; inspect `RELEASE_SCHEMA_RECOVERY_RECEIPT`. An uncertain initialize result is never retried automatically. The manual workflows below remain for recovery.

### One-off Development schema initialization

`initialize-development-schema.yml` is a manual, Development-only exception for an explicitly authorized schema upgrade. Supply `VERIFICATION_PIPELINE_ID` for the current `dev` revision's completed protected-branch checks. Runtime Secrets remain in the existing branch-scoped Vercel environment; the workflow does not export them. Ordinary builds and deployments keep initialization disabled.

The workflow snapshots the existing Development maintenance dispatcher and stable aliases, disables that dispatcher, and deploys a temporary protected Go service with no cron configuration. It verifies removal of the old dispatcher and waits its full 300-second function limit before sending one authenticated initialization request. A short-lived challenge, exact revision, exact Development database origins and runtime configuration checks guard that request. Preflight performs no database operations. The task initializes both existing stores through `--initialize-only`, then removes its private deployment if it has no aliases. An uncertain initialization response must be investigated before retrying.

The calendar-mirror upgrade changes the scheduling readiness marker to `scheduling-turso-v2-calendar-mirrors`; the previous runtime will reject that marker. Complete the accepted Development candidate and stable-alias handover promptly after initialization. Production is never a target of this task. Keep the workflow receipt and prior schedule state: Preview schedules recreated by the normal release can be inactive, so verify the new dispatcher's exact branch, creator, namespace, path and hourly cadence, then restore its prior active/inactive state explicitly. Do not assume redeployment restores dispatching.

Three Spindle workflows retain existing Linux verification: Go formatting/vet/tests, AppView packaged runtime/image checks, and Web coverage/spec/type/lint/build/image checks. The shared wrapper checks `TANGLED_SHA` against a clean checkout before and after commands, then emits commit/tree evidence. Deployment must read all expected workflow results from the selected spindle at that exact SHA and reject missing, failed, stale or mismatched results.

Apple CI/CD is outside this migration's current scope. The user will configure Xcode Cloud later. Do not configure Namespace or a local Mac runner, and do not claim native CI parity until Xcode Cloud is accepted.

## Issue preservation

The official Tangled Git importer excludes issues and pull requests. Export all GitHub issues and comments into a private snapshot, including open and closed states, state reasons, labels, assignees, milestones, dates and original URLs. Archive PR data separately; do not import PRs as ordinary issues. Preserve GitHub attachments until target accessibility has been checked.

`scripts/migrations/tangled-issues.mjs` plans deterministic ticket, label and comment records. Every imported body records its original author/date/URL; the native Tangled author is the migration account. Native assignee DIDs cannot be inferred from GitHub usernames. Unsupported milestone/history metadata remains in the snapshot and provenance, rather than being silently discarded.

The import requires authenticated owner access to the repository DID's knot and author attestations on the owner's PDS. Resolve the repository identity freshly before writing. Keep a private operation checkpoint with source hash, written payload hash, URI/CID and attribution stage. Re-read a ticket's current CID immediately before importing each comment. A written record with attribution pending must retry only the attestation, never create a duplicate ticket/comment.

Verify ticket/comment/label counts, final states and content hashes against the snapshot before closing the GitHub tracker. Publish a source-number-to-Tangled-URI crosswalk without credentials. Keep GitHub available for original links and attachment recovery; archiving or disabling issues must wait for acceptance.

## Recovery

Retain the pre-migration ref inventory, exported records and previous Vercel deployment IDs privately. Repointing a local Git remote is reversible. Do not delete GitHub or Tangled branches, tickets, storage resources or recovery artifacts during this migration. If direct deployment fails, leave the existing accepted Vercel deployment serving and report the failing exact commit; do not bypass verification or reinitialize databases.
