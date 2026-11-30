# Issue #385: ATCR container pilot compatibility assessment

Assessment date: 2026-11-29. Current status: **Production released and healthy; canonical image renamed to AppView**. ATCR publication, VCR staging, the supported FROM-only Services build and complete imported runtime-content equality are verified. The canonical image is now `atcr.io/samclemente.me/social-wire-appview`; its present scope remains Semble/L@tr integrations. ATCR vulnerability/SBOM metadata awaits the storage provider's scanner. Earlier sections retain the investigation chronology; the latest results appear below. Issue remains open until remaining pilot acceptance is recorded.

## Pilot selection

Use `integrations` (`services/appview/cmd/integrations/main.go`) for the first experiment. It owns `/xrpc/link.latr.*` and `/v1/semble/*`, with the existing ownership rules in `scripts/vercel-config.ts`. Its specialized runtime opens neither AppView nor scheduling databases, draft storage, ingestion, or maintenance services. `TestIntegrationsDoNotOpenEitherDatabaseOrConfigureUnownedServices` already checks that isolation and database-free readiness. It offers real authenticated API behavior without starting with the reader bootstrap, scheduling, or maintenance surfaces.

Keep native Next.js and all five other Go surfaces on their current path. Preserve route ownership, `sfo1`, 300-second limits, existing Development configuration and resource identities. The specialized runtime already requires serverless mode and external jobs, and starts no interval worker. Container packaging must preserve those checks.

The portable `services/appview/Dockerfile.standalone` is not a suitable pilot image unchanged: it packages the combined AppView, SQLite backup/preflight tools, and a standalone entrypoint. A future pilot image should compile only `./cmd/integrations`, use immutable builder/runtime image digests, include required CA certificates, and execute the binary directly as a non-root user. The dedicated image is now implemented as `services/appview/Dockerfile.integrations`; default deployment configuration remains native Go until the delivery gate below is resolved.

## ATCR publication approach

Approved publishing identity: `samclemente.me`. Image repository: `atcr.io/samclemente.me/social-wire-integrations`. This follows ATCR's handle namespace convention; the installed credential helper lists that identity locally, but CI credential provisioning and registry publication remain outstanding.

[ATCR architecture](https://atcr.io/learn-more) describes OCI distribution, PDS manifest records and separate blob storage. [Installation/authentication](https://atcr.io/install) documents Docker login using a handle and ATProto app password. The registry project's [historical release workflow](https://tangled.org/evan.jarrett.net/at-container-registry/commit/9bb5ae0e840bb3e1ed00cbb0f9fbc1a1df661db4) demonstrates noninteractive Buildah login using `--password-stdin`.

The implementation uses a dedicated protected credential, temporary Docker auth configuration, stdin authentication, and cleanup on exit. Never put credentials into build arguments, layers, artifacts or logs. Publish a full-commit tag, record the immutable manifest digest and owner DID, verify the retrieved manifest hash, and accept a fresh pull by digest rather than a mutable tag. Publication, private-image behavior and retention guarantees remain unverified.

## Delivery gate and current blocker

[Vercel Container Runtime](https://vercel.com/docs/functions/runtimes/container) documents a Dockerfile/Containerfile build followed by a push into VCR. Services select a Dockerfile entrypoint. This does not itself demonstrate deploying an arbitrary ATCR image by digest, external private-registry authentication, or runtime provenance back to that artifact.

A digest-pinned `FROM atcr.io/...@sha256:...` wrapper is a candidate staging experiment, not an accepted delivery mechanism. Even without compiling application source, the platform may create or optimize another manifest. It needs proof of supported registry access, preserved executable/layers/configuration, and the relationship between ATCR, VCR and deployed digests. An independent source rebuild or silently substituting VCR as the canonical registry would fail the issue's criteria.

Required evidence before enabling a pilot:

1. Supported import/reference mechanism, including whether public images are required or how private-image pull credentials are supplied securely.
2. Actual tested ATCR digest, platform import/build output and resulting VCR/runtime identity; verify application bytes and any platform changes. Pin every input and retain the provenance record.
3. Same accepted artifact deployed without an independent application source build, through the existing exact-commit manual Tangled Development flow.

Until those are demonstrated, retain `framework: go` and the existing verification/deploy workflows. No registry publication, deployment, alias handover, resource change, schema initialization or secret rotation was performed by this assessment.

## Deferred acceptance procedure

Once the delivery gate is resolved, capture a native-Go Development baseline before changing packaging. Record revision, deployment ID, region, workload, concurrency, request counts, warmup and sampling windows. Compare the same workload against the container deployment: cold starts, warm p50/p95, errors, CPU/memory, image bytes, build/deploy durations and available cost indicators. Report unavailable metrics rather than inferring savings.

Run existing Go tests/vet/format checks, API contracts, Web verification and the new exact-image startup/readiness/API smoke checks. Check authenticated integrations behavior as well as readiness; a 200 health response alone is insufficient. Verify unrelated routes still reach their owning services.

Verify Preview scale-down/restart and SIGTERM cleanup against the platform behavior documented by Vercel, with no duplicate background work or reliance on local persistence. Rehearse alias rollback to the recorded native-Go Development deployment, verify routes and real API behavior, and record state continuity. Record an explicit go/no-go before expanding scope. Production requires separate release acceptance after Development.

## Implemented CI experiment

`.tangled/workflows/pilot-atcr.yml` runs only manually on `dev`. It requires the existing exact-commit Go, image and Web verification pipeline to have succeeded, selected through `TANGLED_INPUT_VERIFICATION_PIPELINE_ID`. It verifies canonical repository identity, clean checkout and current remote Development tip before publication; it never deploys or hands over aliases.

`scripts/ci/atcr-pilot.mjs` builds Linux amd64 with digest-pinned Go 1.27.4 and distroless nonroot inputs. It accepts the local image by immutable image ID, publishes a full-commit tag, hashes the exact registry manifest bytes, validates the manifest config descriptor, pulls the manifest by immutable digest, compares full runtime configuration and filesystem layers against the accepted local image, and reruns the smoke checks. Local image IDs are recorded separately because Docker containerd stores do not necessarily use the config digest as the local ID. Build and smoke processes use a separate empty Docker configuration and allowlisted environment; registry credentials are supplied only through stdin for login. Buildx provenance is disabled so the accepted artifact is a single runtime manifest rather than an attestation index.

Configure exactly one protected repository secret:

- Preferred: `ATCR_DEVICE_SECRET`, a dedicated revocable CI device credential beginning with `atcr_device_`.
- Alternative: `ATCR_APP_PASSWORD`, using the documented Docker-login mechanism.

The [device setup page](https://atcr.io/settings/devices) manages setup/revocation. The credential helper performs browser-approved issuance; the [pinned ATCR token-handler source](https://tangled.org/evan.jarrett.net/at-container-registry/blob/18993d82b8ba653d6507091fadce183f946ab965/pkg/auth/token/handler.go) confirms device credentials work through the same Docker Basic-auth exchange. Device credentials depend on ATCR retaining a usable OAuth session; an expired session requires interactive renewal. Do not put either secret in Git, commands, issue comments, receipts or build arguments. The helper is already installed locally and lists `samclemente.me`; this is not proof of current registry authentication or CI availability.

`scripts/ci/atcr-pilot-workflow.mjs` emits provenance checkpoints and an `ATCR_PILOT_RECEIPT` containing commit/tree, pipeline, registry manifest digest and runtime image IDs. Publication alone retains `platformImportVerified: false`; optional VCR staging is described below. The original local FROM-wrapper experiment is not a deployment prerequisite: ATCR requires authenticated pulls, so the selected delivery path uses an authenticated ATCR pull followed by a verified VCR copy.

## Local verification

- Actual Linux amd64 Docker build passed. Runtime image size: 8,712,922 bytes; local image ID `sha256:9faa5a8fcc43941f28fb1f169640319c8bfd2b1c8ea76d4e5ab2fa75f05fc763` (local build, not an ATCR manifest digest or committed CI artifact).
- Actual image smoke passed with nonroot, read-only filesystem, no capabilities and fixture-only endpoints/secrets: readiness and health 200; owned Semble/L@tr auth boundaries 401; reader/maintenance routes 404; SIGTERM exit 0 without OOM. This does not verify authenticated service behavior upstream.
- An actual local FROM-only wrapper preserved runtime configuration and filesystem layers.
- Full Go test/vet suite passed. All 3,362 Web tests passed; Web typecheck and lint passed. CI Node tests passed. The Web production build passed after moving the stale Turbopack cache aside and rerunning with permission for its local worker port. The first sandbox build failure had been cached; no application source change was required.

Still outstanding: committed/published source and protected-branch CI execution, ATCR push/pull, Vercel import and private/public visibility proof, native-vs-container measurements, real authenticated API acceptance, hosted scale-down/restart, rollback and adoption decision. No Production rollout is implemented or authorized by this experiment.

## Optional Vercel staging implementation

After the publishing credential was provisioned, the pinned Vercel CLI 65.16.0 artifact was inspected. Its `@vercel/container` 26.0.0 builder supports prebuilt OCI references using a service's `runtime: "container"` and digest `entrypoint`. This is more direct than rebuilding a FROM wrapper. The [builder source](https://github.com/vercel/vercel/blob/main/packages/container/src/image-source.ts) describes that channel; compatibility must still pass in the hosted experiment.

Manual input `STAGE_CONTAINER=true` opts the same Development workflow into staging after ATCR acceptance. `stage-atcr-vcr.mjs` copies the accepted image to a private VCR repository named `social-wire-integrations` in the existing Web project, without compiling application source. It verifies project/team identities, hashes the resulting manifest and compares the fresh VCR pull's complete runtime configuration and filesystem layers with the ATCR image. ATCR stays canonical; VCR is explicitly a platform staging copy. Manifest digests may differ if registry serialization changes, so both are recorded alongside content verification.

`stage-atcr-vercel-pilot.mjs` uses a private exact-commit source archive and Development Preview settings. Only integrations becomes a prebuilt container; Next.js and the other Go surfaces retain their existing builders. It checks the emitted `.vercel/output/services/integrations/functions/container.func/.vc-config.json` handler is exactly the verified VCR digest, with `sfo1` and 300 seconds, then deploys that inspected output using `--prebuilt`. No independent integrations source build occurs during promotion. Build credentials and pulled environment files remain in the temporary archive and are removed afterward; receipts contain no credentials.

The initial staging implementation cleared maintenance schedules to avoid a second dispatcher. Hosted inspection later disproved the assumption that an unaliased deployment leaves branch schedules intact: Vercel reconciles them during deployment. The corrected implementation preserves the native schedule definition and its stable maintenance key. Live aliases remain gated separately. The frozen Development domain bindings are checked before and after staging; successful staging returns a candidate URL and `aliasesActivated: false`.

Development rollback baseline captured before staging: both `testing.thesocialwire.app` and `api.testing.thesocialwire.app` point to `dpl_7HQeYNzduq24nCkVPbsHPaF6jqMT` in retained project `prj_LvFeZ9T0TFKITd8TmARy0a0sj8nV`. This records the observed baseline, not a completed rollback rehearsal.

The staged candidate explicitly sets deployment `PORT=8081` (including the generated candidate configuration), matching the nonroot image's listener. Vercel documents port 80 as its default and requires a `PORT` override for other listeners; image `EXPOSE` alone is not treated as hosted-routing evidence. Persistent project settings and native source configuration are unchanged.


## First hosted publication result

Protected Development verification `3n3i4vi4mtn22` passed all required checks for `ce138bfd`. Pilot `3n3i5fjo64w22` built and smoke-tested the image, authenticated with `ATCR_APP_PASSWORD`, and successfully pushed ATCR manifest `sha256:ef5d580e0482d14c570ea59c9578fbe71cc3b5a82c636fd39bb2fd0f43a09fb8`. It stopped at descriptor parsing before fresh-pull acceptance or Vercel staging; no aliases changed.

The runner has Buildx 0.31.1, whose [formatter implementation](https://github.com/docker/buildx/blob/v0.31.1/util/imagetools/printers.go) special-cases templates beginning with `{{.Manifest` and prints a full report. The bare-digest assumption was incorrect. Both registry readers now parse `{{json .Manifest}}`, retaining exact raw-manifest hashing and runtime-content verification. A local read of the actual pushed artifact verified its raw hash matches that digest.

An empty-credential Docker read also confirmed anonymous ATCR pull is rejected. The workflow therefore no longer runs the obsolete anonymous FROM-wrapper experiment. Registry authentication remains confined to ATCR publication/pull and VCR login; image builds and smoke tests receive no registry credentials. The VCR prebuilt path remains gated on fresh-pull content verification.

## Latest tag and project-scoped staging

At the user's request, ATCR also publishes `social-wire-integrations:latest` as a convenience alias after both image smoke checks and a current-Development-tip check. The tag is verified to resolve to the accepted manifest digest. Full-commit tags and immutable digests remain in receipts, and deployment never selects `latest`.

The already accepted artifact from CI `3n3i7ic7cqv22`, digest `sha256:0c72719b002926867028d888466e336614a6afaa2ae382886abb2233ab158873`, was tagged `latest` without rebuilding and the registry descriptor was checked to match.

That diagnostic run isolated the remaining staging failure to the team-metadata API; project lookup succeeded. The staging code now uses project-scoped VCR repository and project-token endpoints directly, rather than the CLI convenience scope resolver or a separate team-metadata request. Existing project ownership is still verified against the retained team ID. The reviewed namespace is pinned to `sam-clemente-s-team/the-social-wire-web`, and project-name mismatch fails closed. Registry OIDC tokens are supplied to Docker only through stdin and excluded from receipts, logs and child environments. This avoids requesting broader team-read access; actual VCR write permission and hosted delivery still require acceptance.

## Development health and Services import correction

On 2026-11-29 (America/New_York), the existing native Development deployment `dpl_7HQeYNzduq24nCkVPbsHPaF6jqMT` still served `api.testing.thesocialwire.app`. `/readyz` and `/health` returned HTTP 200; `/v1/semble/collections` returned the expected application HTTP 401 without authorization. These checks establish native Development health, not container acceptance. The user authorized Production after successful Development health of this change; Production remains unchanged until that condition is demonstrated.

All protected checks passed for `56cdb38a` in `3n3iior4aed22`. Pilot `3n3ij54ilke22` published, freshly pulled and smoke-tested ATCR digest `sha256:132958645d66bc6f05723f66c464c0b58569d98c3de46b7e4428cdc75fab15a7`, verified `latest`, and mirrored the same digest into the project's VCR `social-wire-integrations` repository. The transport retry preserved the selected exact-commit verification gate and let staging reach Vercel's build step.

The pinned CLI 65.16.0 rejected a digest-valued Services entrypoint with `INVALID_SERVICE_CONFIG`: a container service entrypoint must name a Dockerfile or Containerfile. An isolated build with the same source, configuration and pinned CLI reproduced this error. The container builder's internal prebuilt-image support is insufficient evidence that the Services configuration accepts that channel. No deployment or alias handover resulted.

The [documented Services container path](https://vercel.com/docs/functions/runtimes/container#services) accepts a Dockerfile. An isolated complete build therefore used `Dockerfile.integrations.accepted` containing exactly one `FROM <verified VCR digest>` instruction. It compiled no integrations application source. Next.js and all five other native Go service builds passed. The emitted integrations function selected `vcr.vercel.com/sam-clemente-s-team/the-social-wire-web/integrations@sha256:cf355deb9dc3be45ee452064539f4cb69cf08fc7ee446b40c3f0cada6c306c9c`, runtime `container`, region `sfo1`, maximum duration 300 seconds.

Fresh authenticated pulls of that platform-produced image and the accepted VCR mirror proved their complete Docker runtime `Config` and `RootFS` layers are equal. The changed manifest digest is recorded as platform import/repackaging, not an independently compiled application. This was an isolated build/content comparison only; a hosted container candidate and its API health still require verification before release.

## Hosted Development acceptance and pinned release

Protected verification `3n3ijzkevfq22` passed all required checks for `700a87d9`. Pilot `3n3ikjfjdhu22` succeeded and staged `dpl_7HcCcMcSbKLpeWPMjCzsTH8fGs9Y` at `https://the-social-wire-21zzv09fo-sam-clemente-s-team.vercel.app`, without changing live aliases. Its accepted ATCR artifact and verified VCR mirror share digest `sha256:3488d04b7fb8f6137edaba724159f448302ad64945649401e5dfa249a2000195`. The verified platform import is `vcr.vercel.com/sam-clemente-s-team/the-social-wire-web/integrations@sha256:b2c063692da09bbe76440d13d0c8bfbd0132e015f54ed6bf2da03b01fb5a5f41`.

CI verified the platform index hash, selected Linux amd64 child manifest hash, complete pulled runtime configuration and filesystem layers, then checked the emitted container function handler, region and duration policy before prebuilt deployment. Vercel metadata matched the source commit, existing project and Preview environment; required runtime variable names were attached. Candidate Web, deployment-local OAuth metadata and branding resources passed the existing checks.

The actual candidate returned HTTP 200 for `/readyz` and `/health`. Both integrations-owned routes, `/v1/semble/collections` and `/xrpc/link.latr.bookmarks.listBookmarks`, returned their expected application JSON 401 responses without authorization; the ordinary HTTP and XRPC error shapes were checked separately. Each endpoint also passed three repeated manual probes. These establish startup, routing and authentication-boundary health; they do not claim signed-in upstream behavior or a performance improvement.

`config/integrations-artifact.json` permanently selects this accepted artifact for the standard release workflow. It records the original image source commit/tree and healthy Development deployment. Before release, the workflow independently rechecks that deployment's metadata and owned routes, and proves every tracked Docker input remains unchanged relative to the accepted image source. A later release commit is recorded separately from the image source; it does not relabel or recompile the accepted application.

Standard Development and Production releases use their own environment-specific native configuration, preserve maintenance schedules and all other services, create only a FROM-only integrations wrapper, verify the resulting registry/runtime identity, and deploy the inspected output with `--prebuilt`. Existing exact-commit checks, Development parity, current-tip checks and verified alias/promotion handover remain required. Production is staged with `--skip-domain` and checked before promotion. A credential-free CI unit-test step covers the artifact and release guards.

## Comparable probes and schedule correction

A bounded comparison used the same local `vercel curl` method for each origin, 21 sequential GET requests per path/origin, excluding the first from 20 warm samples. All 84 requests returned their expected statuses. Native Development `/readyz` had warm p50/p95 383.8/525.8 ms; the candidate had 365.5/408.1 ms. Native Semble authentication-boundary p50/p95 was 239.9/291.2 ms; the container candidate was 230.4/361.6 ms. The first candidate Semble request took 2,033.3 ms, versus 678.6 ms for native; neither is asserted to be a confirmed cold start. This small, unauthenticated workload establishes neither a general performance improvement nor cost savings. CPU, memory and cost comparisons remain unavailable.

A deployment-specific integrations runtime-log query returned four informational startup records, no error records, no excluded intervals and no further page. Repeated application responses succeeded across those starts. Signed-in upstream behavior, explicit hosted graceful-shutdown completion and rollback rehearsal remain separate acceptance items.

The initial schedule query found one active Production maintenance schedule (`*/15 * * * *`, UTC, jitter 15, GET `/internal/schedules/maintenance`) and zero schedules in the Git-connected Development branch scope. A later query using the actual CI deployment creator and `--git-branch dev` found the hourly static Development schedule, inactive. The default-scope read was incomplete evidence of Development inventory; pre-staging activation state was not captured. Vercel documents that deployment reconciles static schedules, removing omitted definitions, and new Preview schedules start inactive. The pilot configuration is corrected to preserve the native hourly definition and its stable maintenance key. Standard release configuration already preserves that map. Preserve the observed inactive Preview state; enabling background work requires a separate explicit decision. Production remains active, and no maintenance job was manually invoked.

After an idle interval longer than the documented Preview scale-down window, a fresh Semble authentication-boundary request returned its expected JSON 401 in 1,304.7 ms. A second deployment-specific log read showed a fifth informational integrations startup record, with no errors, exclusions or pagination. This observes successful startup/serving again after idle; it does not independently measure completion of the previous instance's SIGTERM cleanup.

## Stable Development release

Protected checks `3n3ikwksdcp22` passed for `be0f9512`, then standard CI release `3n3ile6odre22` succeeded. Both Development aliases were verified on `dpl_DE1zuksorLRvrWFUFFfrXxDSu1u2` (`https://the-social-wire-a838km4jk-sam-clemente-s-team.vercel.app`). The release retained the original accepted ATCR/VCR mirror digest `sha256:3488d04b7fb8f6137edaba724159f448302ad64945649401e5dfa249a2000195`; its independently verified platform import index is `sha256:e1855963acf156ed8f1589927b476a3de58cd51d447947bf6b89aa482483d316`. No independent integrations source compilation occurred.

Direct public requests to `https://api.testing.thesocialwire.app` passed readiness/health 200 and the correct Semble/L@tr application JSON 401 contracts after handover. The release's 48 credential-free CI unit tests passed. The full local CI test set remains 330 passing tests, including the focused schedule-preservation correction.

The actual CLI-user/Development scope contains one static hourly maintenance schedule, `sch_01M8N197QYKX74T3XDYABQPVYC`, inactive. Production's `sch_01M8372XGQJ6C2M46F8P80B65X` remains active every quarter-hour. Schedule inventory must be queried using the deployment creator's user ID for CLI Preview deployments; the Git-only branch scope is a different inventory. The schedule-preservation correction changes CI staging only; application sources, the pinned image, normal release behavior and hosted Development runtime remain unchanged.

## Production result and AppView image rename

Production release `5752156a` succeeded in Tangled CI `3n3imdste7a22`, following successful exact-source Development checks `3n3ilsvbqd322` and main checks `3n3ilv2mitm22`. Both public Production aliases serve `dpl_Hq3EQXsj3StkphxWaktsHJxwM4gy`. Its verified platform import index is `sha256:1835b327f0d1ea09d1232ac302b2d718e47320fe10998f0de9769a642ab7afb1`, preserving the accepted runtime contents. Public health/readiness, owned auth boundaries, synthetic invalid-token behavior, Web pages and canonical OAuth metadata passed. The post-release error/fatal scan returned zero records with no exclusions or further page. Production retains one active quarter-hour maintenance schedule; Development's hourly schedule remains inactive.

At the user's request, the canonical image repository is renamed from `social-wire-integrations` to **`social-wire-appview`**. The existing accepted digest `sha256:3488d04b7fb8f6137edaba724159f448302ad64945649401e5dfa249a2000195` was copied without recompilation. Its original source-commit tag (`700a87d90c2a4d33d44a37d455bbd5e84bdf0e64`) and `latest` were published under the new ATCR name. Raw manifest hashing proved the digest unchanged. The new VCR mirror `vcr.vercel.com/sam-clemente-s-team/the-social-wire-web/social-wire-appview` was freshly pulled and its complete runtime configuration and filesystem layers compared with the accepted artifact. The old ATCR pull reference still resolves; no old repository or image was deleted.

The reviewed manifest and future publication/verification guards now select the new repository. The original qualification used the previous names; this is a verified alias/copy of that exact immutable artifact, not a new application build. Internal service identity remains `integrations`, including its Dockerfile, route ownership and platform-produced VCR `/integrations@...` handler. The rename prepares a broader image name without expanding runtime scope. Existing live deployments were not changed by the rename.

## ATCR vulnerability and SBOM metadata blocker

The [upstream scanning contract](https://tangled.org/evan.jarrett.net/at-container-registry/blob/18993d82b8ba653d6507091fadce183f946ab965/docs/SBOM_SCANNING.md) establishes that these UI tabs read a hold-owned `io.atcr.hold.scan` record and its SPDX-JSON SBOM/Grype report blobs. OCI referrers or a locally generated CI SBOM do not populate those fields. Only the provider's authenticated scanner submits the result; there is no publisher-facing rescan or scan-upload API in the reviewed source.

The released digest is stored on hold `did:plc:wnbpdx4bn5uts5yd2o2g3gnm` at `https://us-chi1.cove.seamark.dev`. Its public scan-record lookup returns 404, and the renamed ATCR page renders "No scan record found" in both tabs. The publishing identity's own public crew record confirms tier `free`; the hold's live `io.atcr.hold.listTiers` policy sets `scanOnPush: false` for that tier. Proactive discovery is provider-operated (upstream runs it every four hours when enabled), and scanner capacity/configuration is outside this repository's control. No paid upgrade, provider message, scanner credential or fabricated scan record was created.

Required provider action: check discovery and scanner/queue health, then backfill Syft SPDX and Grype reports for publisher `did:plc:qy5pluw2bsuq2x6albsgkvx3`, repository `social-wire-appview`, manifest `sha256:3488d04b7fb8f6137edaba724159f448302ad64945649401e5dfa249a2000195`. Scan results are keyed by digest, so the same result describes the unchanged released artifact after its rename. Until that signed record and both blobs exist, the tabs remain unpopulated and no zero-vulnerability claim is made.
