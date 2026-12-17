import { actionsContext, verifyRun } from './github-runs.mjs';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyCheckout, verifyProductionParity, verificationEnvironment } from './tangled-verify.mjs';
import { readContainerArtifact, validateContainerArtifact, verifyContainerArtifactSource, containerInputChanges,
  applyContainerArtifact, containerArtifactReceipt, containerHandlers, verifyContainerBuildOutput, writeContainerWrappers } from './container-artifact.mjs';
import { verifyPlatformImport } from './stage-atcr-vcr.mjs';

export const unifiedWorkflow = 'ci.yml';
export const verificationShards = new Map([
  [unifiedWorkflow, ['ci', 'docs', 'contracts']],
  ['ci-go.yml', ['go']],
  ['ci-appview-image.yml', ['appviewImage']],
  ['ci-web.yml', ['web']],
  ['ci-web-image.yml', ['webImage']],
]);
export const releaseWorkflow = 'ci-release.yml';
export const requiredWorkflows = ['verify-go.yml', 'verify-appview-image.yml', 'verify-web.yml'];
const shaPattern = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;
const failureStates = new Set(['failed', 'timeout', 'cancelled', 'blocked']);
const pushType = 'org.tangled.event.push';
const manualType = 'org.tangled.ci.trigger.manual';
const canonicalRepo = 'did:plc:k5ntnrs3u7ttf2zzdod4bdln';
const developmentAliasBranch = 'chore/remove-editorial-feeds';

function httpsOrigin(raw) {
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('A public HTTPS spindle origin is required.');
  return url.origin;
}

export function deploymentContext(environment, { allowPush = false, allowSelfManual = false } = {}) {
  if (environment.GITHUB_ACTIONS === 'true') return { ...actionsContext(environment, allowPush), repo: canonicalRepo };
  const branch = environment.TANGLED_REF_NAME;
  if (!['main', 'dev'].includes(branch) || environment.TANGLED_REF !== `refs/heads/${branch}`) throw new Error('Deployments require an explicit main or dev branch.');
  const kind = environment.TANGLED_PIPELINE_KIND;
  if (kind !== 'manual' && !(allowPush && kind === 'push')) throw new Error('Unsupported pipeline trigger.');
  if (!shaPattern.test(environment.TANGLED_SHA ?? '')) throw new Error('A full immutable deployment commit is required.');
  if (!/^did:[a-z0-9]+:[A-Za-z0-9._:%-]+$/.test(environment.TANGLED_REPO_REPO_DID ?? '')) throw new Error('Repository DID is required.');
  if (!/^[A-Za-z0-9._~-]{1,128}$/.test(environment.TANGLED_PIPELINE_ID ?? '')) throw new Error('Pipeline ID is required.');
  const spindle = httpsOrigin(environment.TANGLED_SPINDLE_URL);
  const pipeline = environment.TANGLED_PIPELINE_ID;
  const selected = environment.TANGLED_INPUT_VERIFICATION_PIPELINE_ID;
  let verificationPipeline;
  if (kind === 'push') {
    if (environment.TANGLED_REPO_REPO_DID !== canonicalRepo || spindle !== 'https://spindle.tangled.network') throw new Error('Push deployments require the canonical repository and spindle.');
    if (selected !== undefined) throw new Error('Push deployments verify their own pipeline.');
    verificationPipeline = pipeline;
  } else if (allowSelfManual && selected === undefined) {
    if (environment.TANGLED_REPO_REPO_DID !== canonicalRepo || spindle !== 'https://spindle.tangled.network') throw new Error('Self-verified manual deployments require the canonical repository and spindle.');
    verificationPipeline = pipeline;
  } else if (!/^[A-Za-z0-9._~-]{1,128}$/.test(selected ?? '')) {
    throw new Error('An explicit verification pipeline ID is required.');
  } else {
    verificationPipeline = selected;
  }
  if (environment.TANGLED_PIPELINE_SOURCE && environment.TANGLED_PIPELINE_SOURCE !== environment.TANGLED_REPO_REPO_DID) throw new Error('Fork source cannot deploy.');
  const topology = environment.TANGLED_VERCEL_TOPOLOGY;
  if (!['split', 'consolidated'].includes(topology)) throw new Error('Explicit split or consolidated deployment topology is required.');
  return {
    branch, sha: environment.TANGLED_SHA, repo: environment.TANGLED_REPO_REPO_DID,
    pipeline, kind, verificationPipeline, spindle, topology,
    appEnv: branch === 'main' ? 'prod' : 'dev', target: branch === 'main' ? 'production' : 'preview',
  };
}

function assertWorkflowFileSource(pipeline, context, id) {
  const matches = pipeline.workflows.filter(workflow => workflow.id === id);
  if (matches.length !== 1) throw new Error(`Required verification is missing or ambiguous: ${id}`);
  const workflow = matches[0], source = workflow.definition?.source;
  if (workflow.definition?.id !== id || source?.repo !== context.repo || source?.commit !== context.sha ||
    source?.path !== `.tangled/workflows/${id}` ||
    source?.$type !== 'org.tangled.ci.defs#fileSource') throw new Error(`Verification provenance is invalid: ${id}`);
  return workflow;
}

/** Verify pipeline identity, trigger, and exact file-based provenance for a workflow ID. */
export function verifyWorkflowProvenance(pipeline, context, workflowId = unifiedWorkflow) {
  if (!pipeline || pipeline.id !== context.verificationPipeline || pipeline.repo !== context.repo || pipeline.commit !== context.sha ||
    (pipeline.sourceRepo && pipeline.sourceRepo !== context.repo)) throw new Error('Pipeline identity does not match the deployment.');
  const trigger = pipeline.trigger;
  if (!trigger || trigger.repo !== context.repo || trigger.ref !== `refs/heads/${context.branch}` ||
    (trigger.$type !== pushType && !(context.kind === 'manual' && trigger.$type === manualType)) ||
    (trigger.$type === pushType ? trigger.newSha : trigger.commit) !== context.sha) throw new Error('Pipeline trigger does not match the protected branch revision.');
  if (!Array.isArray(pipeline.workflows) || pipeline.workflows.length > 50) throw new Error('Invalid pipeline workflows.');
  const workflow = assertWorkflowFileSource(pipeline, context, workflowId);
  if (failureStates.has(workflow.status)) throw new Error(`Required verification did not succeed: ${workflowId}`);
  if (!['pending', 'scheduled', 'running', 'success'].includes(workflow.status)) throw new Error(`Unknown verification status: ${workflowId}`);
  return { workflow, trigger };
}

/** Accept only explicitly selected file-based checks on this exact protected revision. */
export function pipelineVerified(pipeline, context) {
  if (!pipeline || pipeline.id !== context.verificationPipeline || pipeline.repo !== context.repo || pipeline.commit !== context.sha ||
    (pipeline.sourceRepo && pipeline.sourceRepo !== context.repo)) throw new Error('Pipeline identity does not match the deployment.');
  const trigger = pipeline.trigger;
  if (!trigger || trigger.repo !== context.repo || trigger.ref !== `refs/heads/${context.branch}` ||
    (trigger.$type !== pushType && !(context.kind === 'manual' && trigger.$type === manualType)) ||
    (trigger.$type === pushType ? trigger.newSha : trigger.commit) !== context.sha) throw new Error('Pipeline trigger does not match the protected branch revision.');
  if (!Array.isArray(pipeline.workflows) || pipeline.workflows.length > 50) throw new Error('Invalid pipeline workflows.');
  const split = pipeline.workflows.some(workflow => verificationShards.has(workflow.id) || workflow.id === releaseWorkflow);
  // The explicitly dispatched ci.yml run verifies every section itself. Pushes
  // use independent VMs and must supply every exact-revision verification shard.
  const expected = split ? (trigger.$type === manualType && pipeline.workflows.length === 1
    ? [unifiedWorkflow] : [...verificationShards.keys()]) : requiredWorkflows;
  let complete = true;
  for (const id of expected) {
    const workflow = assertWorkflowFileSource(pipeline, context, id);
    if (failureStates.has(workflow.status)) throw new Error(`Required verification did not succeed: ${id}`);
    if (!['pending', 'scheduled', 'running', 'success'].includes(workflow.status)) throw new Error(`Unknown verification status: ${id}`);
    if (workflow.status !== 'success') complete = false;
  }
  return complete;
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function fetchPipeline(context, { request = fetch, sleep = delay, retries = 1 } = {}) {
  const url = new URL('/xrpc/org.tangled.ci.getPipeline', context.spindle);
  url.searchParams.set('repo', context.repo); url.searchParams.set('pipeline', context.verificationPipeline ?? context.pipeline);
  let response;
  for (let connectionAttempt = 0; connectionAttempt <= retries; connectionAttempt++) {
    try {
      // Long synchronous image operations can outlive a pooled connection.
      response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(15_000), headers: { Accept: 'application/json', Connection: 'close' } });
      break;
    } catch (error) {
      if (connectionAttempt === retries) {
        const code = /^[A-Z0-9_]{1,64}$/.test(error.cause?.code ?? '') ? error.cause.code : 'unavailable';
        throw new Error(`Spindle verification request failed (code ${code}).`);
      }
      await sleep(200 * (connectionAttempt + 1));
    }
  }
  if (!response.ok) throw new Error(`Spindle verification query failed (${response.status}).`);
  const body = await response.text();
  if (Buffer.byteLength(body) > 1024 * 1024) throw new Error('Spindle verification response is too large.');
  return JSON.parse(body);
}

/**
 * Finds the push verification pipeline for a manual protected release.
 * Single-slot Spindle cannot run the release beside its own push shards, so a
 * later manual release verifies the newest push of this exact branch revision.
 */
export async function findPushVerificationPipeline(environment, { request = fetch, pages = 5 } = {}) {
  const branch = environment.TANGLED_REF_NAME, sha = environment.TANGLED_SHA, repo = environment.TANGLED_REPO_REPO_DID;
  if (!['main', 'dev'].includes(branch) || environment.TANGLED_REF !== `refs/heads/${branch}`) throw new Error('Deployments require an explicit main or dev branch.');
  if (!shaPattern.test(sha ?? '')) throw new Error('A full immutable deployment commit is required.');
  const spindle = httpsOrigin(environment.TANGLED_SPINDLE_URL);
  if (repo !== canonicalRepo || spindle !== 'https://spindle.tangled.network') throw new Error('Manual releases require the canonical repository and spindle.');
  let cursor;
  for (let page = 0; page < pages; page++) {
    const url = new URL('/xrpc/org.tangled.ci.queryPipelines', spindle);
    url.searchParams.set('repo', repo); url.searchParams.set('limit', '50');
    if (cursor) url.searchParams.set('cursor', cursor);
    const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(15_000), headers: { Accept: 'application/json', Connection: 'close' } });
    if (!response.ok) throw new Error(`Spindle pipeline query failed (${response.status}).`);
    const body = await response.text();
    if (Buffer.byteLength(body) > 4 * 1024 * 1024) throw new Error('Spindle pipeline response is too large.');
    const { pipelines, cursor: next } = JSON.parse(body);
    if (!Array.isArray(pipelines)) throw new Error('Invalid Spindle pipeline response.');
    const match = pipelines.find(pipeline => pipeline?.repo === repo && pipeline.commit === sha &&
      pipeline.trigger?.$type === pushType && pipeline.trigger.ref === `refs/heads/${branch}` && pipeline.trigger.newSha === sha);
    if (match) {
      if (!/^[A-Za-z0-9._~-]{1,128}$/.test(match.id ?? '')) throw new Error('Invalid verification pipeline ID.');
      return match.id;
    }
    if (typeof next !== 'string' || !next || next === cursor) break;
    cursor = next;
  }
  throw new Error('No push verification pipeline exists for this protected revision.');
}

async function verificationStatus(context, { request = fetch, sleep = delay } = {}) {
  if (context.github) {
    await verifyRun(context.verificationPipeline, 'ci.yml', context.branch, context.sha, { request });
    return { complete: true, trigger: { $type: manualType } };
  }
  const pipeline = await fetchPipeline(context, { request, sleep });
  return { complete: pipelineVerified(pipeline, context), trigger: pipeline.trigger };
}

export async function waitForVerification(context, {
  request = fetch, sleep = delay, attempts = 180, intervalMS = 10_000,
} = {}) {
  if (!Number.isInteger(attempts) || attempts < 1 || attempts > 180 || !Number.isInteger(intervalMS) || intervalMS < 0 || intervalMS > 10_000) throw new Error('Invalid verification wait bounds.');
  for (let attempt = 0; attempt < attempts; attempt++) {
    const status = await verificationStatus(context, { request, sleep });
    if (status.complete) return status;
    if (attempt + 1 < attempts) await sleep(intervalMS);
  }
  throw new Error(attempts === 1 ? 'Selected verification pipeline has not completed all required checks.' : 'Required verification did not finish within the deployment deadline.');
}

export function deploymentTargets(context, environment, { exists = existsSync, cwd = process.cwd() } = {}) {
  const web = environment.VERCEL_WEB_PROJECT_ID, appview = environment.VERCEL_APPVIEW_PROJECT_ID;
  if (!/^prj_[A-Za-z0-9]+$/.test(web ?? '') || !/^team_[A-Za-z0-9]+$/.test(environment.VERCEL_ORG_ID ?? '')) throw new Error('Verified Vercel team and project IDs are required.');
  if (context.topology === 'consolidated') {
    if (!exists(join(cwd, 'vercel.ts')) || !exists(join(cwd, 'scripts/render-vercel-config.ts'))) throw new Error('Consolidated source configuration is missing.');
    return [{ name: 'consolidated', project: web, root: '.', domains: context.branch === 'dev' ? ['testing.thesocialwire.app', 'api.testing.thesocialwire.app'] : [] }];
  }
  if (!/^prj_[A-Za-z0-9]+$/.test(appview ?? '') || appview === web) throw new Error('Split topology requires two distinct existing projects.');
  if (!exists(join(cwd, 'apps/web/vercel.json')) || !exists(join(cwd, 'services/appview/scripts/vercel-config.ts'))) throw new Error('Split source configuration is missing; do not activate consolidation implicitly.');
  return [
    { name: 'appview', project: appview, root: 'services/appview', domains: context.branch === 'dev' ? ['api.testing.thesocialwire.app'] : [] },
    { name: 'web', project: web, root: 'apps/web', domains: context.branch === 'dev' ? ['testing.thesocialwire.app'] : [] },
  ];
}

export function assertCurrentBranch(context, readGit) {
  const output = readGit(['ls-remote', '--exit-code', 'origin', `refs/heads/${context.branch}`]).trim();
  const lines = output.split('\n');
  if (lines.length !== 1 || lines[0] !== `${context.sha}\trefs/heads/${context.branch}`) throw new Error('Deployment branch moved; the newer revision must be verified instead.');
}

export function deploymentArguments(context, target) {
  const args = ['deploy', '--yes', '--project', target.project, '--environment', context.target,
    '--meta', `tangledCommitSha=${context.sha}`, '--meta', `tangledPipelineId=${context.pipeline}`,
    '--meta', `tangledVerificationPipelineId=${context.verificationPipeline}`];
  if (context.target === 'production') args.push('--skip-domain');
  // Vercel's GitHub-linked project uses these compatibility keys to attach the
  // dev Preview variables. Uploaded source and generic Git metadata stay Tangled.
  if (context.branch === 'dev' && context.target === 'preview') args.push('--meta', 'githubDeployment=1', '--meta', 'githubCommitRef=dev');
  for (const [key, value] of Object.entries({ APP_ENV: context.appEnv, VERCEL_GIT_COMMIT_REF: context.branch, DEPLOY_SCHEMA_INITIALIZATION: 'false' })) {
    args.push('--env', `${key}=${value}`, '--build-env', `${key}=${value}`);
  }
  return args;
}

// Provider diagnostics can contain credentials or signed URLs. Emit only a
// fixed classification, never the matched text or the child error as a cause.
export function commandFailureClass(error) {
  const tail = value => typeof value === 'string' ? value.slice(-65536)
    : Buffer.isBuffer(value) ? value.subarray(-65536).toString('utf8') : '';
  const diagnostic = `${tail(error.stderr)}\n${tail(error.stdout)}`;
  if (error.code === 'ETIMEDOUT') return 'command_timeout';
  if (error.code === 'ENOBUFS' || /maxBuffer|ERR_CHILD_PROCESS_STDIO_MAXBUFFER/i.test(diagnostic)) return 'command_buffer';
  const classes = [
    ['upload_rate_limit', /api-upload-free/i],
    ['registry_image_quota', /VCR[_A-Z]*(?:LIMIT|QUOTA)|50 images|(?:image|registry|repository)[^\n]{0,80}(?:quota|limit)|(?:quota|limit)[^\n]{0,80}(?:image|registry|repository)/i],
    ['dns', /ENOTFOUND|EAI_AGAIN|Could not resolve|Temporary failure in name resolution|getaddrinfo/i],
    ['network_timeout', /ECONNRESET|ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|socket hang up|connection timed out|fetch failed/i],
    ['disk_space', /ENOSPC|no space left on device/i],
    ['docker_daemon', /Cannot connect to (?:the )?Docker daemon|Is the docker daemon running|docker[^\n]{0,80}(?:daemon|socket)[^\n]{0,80}(?:unavailable|refused|permission denied)/i],
    ['vercel_auth', /NO_EXISTING_CREDENTIALS_FOUND|No existing credentials found|(?:token|authentication|authorization)[^\n]{0,80}(?:invalid|expired|unauthorized|required|denied)|unauthorized|403 Forbidden|401 Unauthorized/i],
    ['vercel_project', /PROJECT_NOT_FOUND|project[^\n]{0,80}(?:not found|does not exist)|could not retrieve project|invalid project id/i],
    ['vercel_config', /INVALID_CONFIG|Invalid (?:configuration|config)|invalid vercel\.json|unsupported runtime/i],
  ];
  return classes.find(([, pattern]) => pattern.test(diagnostic))?.[0] ?? 'unknown';
}

// Keep failed build output private on the ephemeral runner, outside the source
// archive that staging removes. The public error contains only this trusted path.
function privateReleaseDiagnostic(error, cwd) {
  let directory;
  try {
    directory = mkdtempSync(join(tmpdir(), 'social-wire-vercel-build-failure-'));
    chmodSync(directory, 0o700);
    const archive = resolve(cwd ?? process.cwd());
    if (directory === archive || directory.startsWith(`${archive}${sep}`)) throw new Error('Diagnostic must stay outside the source archive');
    const bytes = value => (Buffer.isBuffer(value) ? value : typeof value === 'string' ? Buffer.from(value) : Buffer.alloc(0)).subarray(-2 * 1024 * 1024);
    for (const stream of ['stdout', 'stderr']) {
      writeFileSync(join(directory, `${stream}.log`), bytes(error[stream]), { mode: 0o600, flag: 'wx' });
    }
    return directory;
  } catch {
    if (directory) { try { rmSync(directory, { recursive: true, force: true }); } catch {} }
    return undefined;
  }
}

export function command(command, args, { cwd, environment = process.env, capture = false, timeout = 30 * 60 * 1000 } = {}) {
  try {
    const output = execFileSync(command, args, { cwd, env: environment, encoding: 'utf8', timeout,
      maxBuffer: 2 * 1024 * 1024, stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit' });
    return capture ? output.trim() : '';
  } catch (error) {
    const diagnostic = capture && command === 'vercel' && ['build', 'deploy'].includes(args[0]) ? privateReleaseDiagnostic(error, cwd) : undefined;
    const status = Number.isInteger(error.status) ? error.status : 'unknown';
    const code = /^[A-Z0-9_]+$/.test(error.code ?? '') ? error.code : 'unavailable';
    throw new Error(`${command} ${args[0] ?? ''} failed (exit ${status}, code ${code}, class ${commandFailureClass(error)}); deployment stopped.${diagnostic ? ` Private diagnostic: ${diagnostic}` : ''}`);
  }
}

export function prepareSourceArchive(cwd, archive, context, clean, execute = command) {
  execute('git', ['clone', '--local', '--no-hardlinks', '--no-checkout', cwd, archive], { environment: clean });
  execute('git', ['checkout', '--detach', context.sha], { cwd: archive, environment: clean });
  execute('git', ['update-ref', `refs/heads/${context.branch}`, context.sha], { cwd: archive, environment: clean });
  execute('git', ['symbolic-ref', 'HEAD', `refs/heads/${context.branch}`], { cwd: archive, environment: clean });
  const remote = execute('git', ['remote', 'get-url', 'origin'], { cwd, environment: clean, capture: true });
  execute('git', ['remote', 'set-url', 'origin', remote], { cwd: archive, environment: clean });
}

// The frozen compatibility branch keeps stable domains off candidate dev builds.
// It is outside the main/dev deploy allowlist; explicit aliases control traffic.
export function verifyPreviewDomainStaging(target, context, environment, execute = command, cwd = process.cwd()) {
  if (context.topology !== 'consolidated' || context.branch !== 'dev' || context.target !== 'preview' || target.name !== 'consolidated') return;
  const team = environment.VERCEL_ORG_ID;
  if (!/^team_[A-Za-z0-9]+$/.test(team ?? '') || !/^prj_[A-Za-z0-9]+$/.test(target.project ?? '')) throw new Error('Preview staging requires a verified team and project.');
  for (const domain of target.domains) {
    const configuration = JSON.parse(execute('vercel', ['api', `/v9/projects/${target.project}/domains/${encodeURIComponent(domain)}?teamId=${team}`, '--method', 'GET'], { cwd, environment, capture: true }));
    if (configuration.name !== domain || configuration.projectId !== target.project || configuration.verified !== true || configuration.gitBranch !== developmentAliasBranch) {
      throw new Error(`Development domain ${domain} must be verified and bound to ${developmentAliasBranch} before staging.`);
    }
  }
}

function loginBrandingImagePaths(html, origin) {
  const assets = new Set();
  const isBranding = path => /^\/_next\/static\/media\/icon\.[A-Za-z0-9._-]+\.png$/.test(path) || /^\/icons\/social-wire-icon-(?:light|dark)-192\.png$/.test(path);
  for (const [tag] of html.matchAll(/<img\b[^>]*>/gi)) {
    const src = tag.match(/\ssrc\s*=\s*(["'])(.*?)\1/i)?.[2];
    if (!src) continue;
    let image;
    try { image = new URL(src.replaceAll('&amp;', '&'), origin); } catch { throw new Error('Login image resource URL is invalid.'); }
    if (image.origin !== origin || image.username || image.password || image.hash) throw new Error('Login image resources must stay on the candidate origin.');
    let original = image;
    if (image.pathname === '/_next/image') {
      try { original = new URL(image.searchParams.get('url') ?? '', origin); } catch { throw new Error('Login image resource URL is invalid.'); }
    }
    if (original.origin === origin && isBranding(original.pathname)) assets.add(`${image.pathname}${image.search}`);
  }
  if (!assets.size) throw new Error('Candidate login page does not render a local branding image.');
  return assets;
}

// Each route is owned by one container surface. An application 401 proves that
// surface's container started and admitted the request through its own router.
export function verifyContainerRoutes(candidate, execute = command) {
  const options = { cwd: candidate.archive, environment: candidate.environment, capture: true };
  const request = (path, method = 'GET') => {
    const raw = execute('vercel', ['curl', path, '--deployment', candidate.url, '--', '--silent', '--show-error', '--max-time', '20',
      '--retry', '2', '--retry-all-errors', ...(method === 'GET' ? [] : ['--request', method]), '--write-out', '\n%{http_code} %{content_type}'], options);
    const split = raw.lastIndexOf('\n');
    const [status, type] = raw.slice(split + 1).trim().split(/\s+/);
    return { status, type, body: raw.slice(0, split) };
  };
  for (const path of ['/v1/semble/collections', '/xrpc/link.latr.bookmarks.listBookmarks']) {
    const { status, type, body: raw } = request(path);
    let body;
    try { body = JSON.parse(raw); } catch { throw new Error('Integrations route did not return the expected application JSON authentication response.'); }
    const expectedApplicationError = path.startsWith('/xrpc/')
      ? body.error === 'AuthRequired' && body.message === 'Missing Authorization header'
      : body.error?.message === 'Missing Authorization header';
    if (status !== '401' || !/^application\/json(?:;|$)/i.test(type ?? '') || !expectedApplicationError) throw new Error('Integrations route did not return the expected application JSON authentication response.');
  }
  for (const [surface, path] of [['publishing', '/xrpc/app.thesocialwire.articleDraft.list'], ['analytics', '/v1/analytics/summary'], ['maintenance', '/internal/cron/scheduling']]) {
    if (request(path).status !== '401') throw new Error(`The ${surface} container did not return its unauthenticated response.`);
  }
}

// Vercel reports provider-specific metadata for a GitHub checkout.
function deploymentRevision({ gitMetadata, meta = {} }) {
  const branch = gitMetadata?.commitRef ?? meta.gitCommitRef;
  const commit = gitMetadata?.commitSha ?? meta.gitCommitSha;
  if (branch == null && commit == null && meta.githubCommitOrg === 'CountableNewt' && meta.githubCommitRepo === 'the-social-wire') {
    return { branch: meta.githubCommitRef, commit: meta.githubCommitSha };
  }
  return { branch, commit };
}

export function verifyDevelopmentArtifact(manifest, environment, execute = command, cwd = process.cwd()) {
  validateContainerArtifact(manifest);
  const team = 'team_bkhdFggoSZpUiLHe0aLuShOR', project = 'prj_LvFeZ9T0TFKITd8TmARy0a0sj8nV';
  if (environment.VERCEL_ORG_ID !== team || environment.VERCEL_PROJECT_ID !== project) throw new Error('Artifact acceptance requires the existing Development project.');
  const deployment = JSON.parse(execute('vercel', ['api', `/v13/deployments/${manifest.development.deploymentId}?teamId=${team}`, '--method', 'GET'], { cwd, environment, capture: true }));
  const { branch, commit } = deploymentRevision(deployment);
  if (deployment.id !== manifest.development.deploymentId || deployment.projectId !== project || deployment.readyState !== 'READY' ||
    branch !== 'dev' || commit !== manifest.source.commit || deployment.url !== new URL(manifest.development.url).hostname ||
    (deployment.target != null && deployment.target !== 'preview') || deployment.meta?.appviewImageSourceCommit !== manifest.source.commit ||
    deployment.meta?.appviewAtcrDigest !== manifest.atcr.digest || deployment.meta?.appviewVcrDigest !== manifest.vcr.digest) throw new Error('Live Development artifact acceptance differs from the reviewed deployment.');
  verifyContainerRoutes({ archive: cwd, environment, url: manifest.development.url }, execute);
}

export function verifyCandidate(candidate, context, execute = command) {
  const team = candidate.environment.VERCEL_ORG_ID;
  if (!/^team_[A-Za-z0-9]+$/.test(team ?? '') || !/^prj_[A-Za-z0-9]+$/.test(candidate.project ?? '')) throw new Error('Candidate team or project identity is invalid.');
  const options = { cwd: candidate.archive, environment: candidate.environment, capture: true };
  const deployment = JSON.parse(execute('vercel', ['api', `/v13/deployments/${new URL(candidate.url).hostname}?teamId=${team}`, '--method', 'GET'], options));
  const { branch, commit } = deploymentRevision(deployment);
  if (!/^dpl_[A-Za-z0-9]+$/.test(deployment.id ?? '') || deployment.projectId !== candidate.project || deployment.readyState !== 'READY' || branch !== context.branch || commit !== context.sha ||
    (context.target === 'production' ? deployment.target !== 'production' : deployment.target != null && deployment.target !== 'preview')) throw new Error('Candidate readiness, deployment identity, target or Git revision metadata is invalid.');
  if (candidate.name !== 'web') {
    // READY confirms the build, not that branch-scoped runtime configuration was
    // attached. Vercel returns only variable names here; never pull their values.
    const required = ['TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN', 'SCHEDULING_TURSO_DATABASE_URL', 'SCHEDULING_TURSO_AUTH_TOKEN',
      'DATABASE_BACKEND', 'RUNTIME_MODE', 'JOBS_RUNNER_MODE', 'JOBS_SECRET', 'CRON_SECRET', 'PDS_ATTESTATION_RECEIPT_SECRET',
      'SOCIAL_DRAFT_STORAGE_KEY', 'SCHEDULING_STORAGE_KEY', 'BLOB_READ_WRITE_TOKEN'];
    const attached = new Set(Array.isArray(deployment.env) ? deployment.env.filter(key => typeof key === 'string') : []);
    // The browser gateway moved to AppView. Native proxy credentials do not
    // authorize Web requests, even when both clients share a deployment.
    if (candidate.name === 'consolidated' && !attached.has('LATR_GATEWAY_CLIENT_CREDENTIAL') &&
      !attached.has('LATR_GATEWAY_OFFICIAL_CLIENT_CREDENTIALS')) {
      required.push('LATR_GATEWAY_CLIENT_ID', 'LATR_GATEWAY_API_KEY');
    }
    const missing = required.filter(key => !attached.has(key));
    if (missing.length) throw new Error(`Candidate runtime configuration is missing required environment variable names: ${missing.join(', ')}.`);
  }
  const curl = (path, image = false) => execute('vercel', ['curl', path, '--deployment', candidate.url, '--', '--fail', '--silent', '--show-error', '--max-time', '20', '--retry', '2', '--retry-all-errors',
    ...(image ? ['--output', '/dev/null', '--write-out', '%{http_code} %{content_type}'] : [])], options);
  if (candidate.name !== 'web') {
    curl('/readyz');
    const path = '/oauth/scheduling/client-metadata.json';
    const scheduling = JSON.parse(curl(path));
    const apiOrigin = context.target === 'production' ? 'https://api.thesocialwire.app' : 'https://api.testing.thesocialwire.app';
    if (scheduling.client_id !== apiOrigin + path) throw new Error('Candidate scheduling metadata does not match the target environment.');
  }
  if (candidate.name !== 'appview') {
    curl('/');
    const metadata = JSON.parse(curl('/oauth-client-metadata.json'));
    if (metadata.client_id !== `${candidate.url}/oauth-client-metadata.json` || !metadata.redirect_uris?.includes(`${candidate.url}/callback`)) throw new Error('Candidate Web OAuth metadata is not deployment-local.');
    for (const asset of loginBrandingImagePaths(curl('/login'), candidate.url)) {
      const [status, mime] = curl(asset, true).trim().split(/\s+/);
      if (status !== '200' || !/^image\//i.test(mime ?? '')) throw new Error('Candidate login branding resource must return HTTP 200 with an image content type.');
    }
  }
  if (candidate.artifact) verifyContainerRoutes(candidate, execute);
  return deployment.id;
}

export async function activateCandidate(candidate, context, execute = command, {
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), attempts = 60, intervalMS = 1000, beforeMutation = () => {},
} = {}) {
  const team = candidate.environment.VERCEL_ORG_ID;
  if (!/^team_[A-Za-z0-9]+$/.test(team ?? '') || !/^prj_[A-Za-z0-9]+$/.test(candidate.project ?? '') || !/^dpl_[A-Za-z0-9]+$/.test(candidate.id ?? '')) throw new Error('A verified candidate deployment, team and project are required for activation.');
  const options = { cwd: candidate.archive, environment: candidate.environment, capture: true };
  if (context.target === 'production') {
    if (!Number.isInteger(attempts) || attempts < 1 || attempts > 60 || !Number.isInteger(intervalMS) || intervalMS < 0 || intervalMS > 1000) throw new Error('Invalid promotion wait bounds.');
    const domainPage = JSON.parse(execute('vercel', ['api', `/v9/projects/${candidate.project}/domains?teamId=${team}&limit=100`, '--method', 'GET'], options));
    if (!Array.isArray(domainPage.domains) || domainPage.pagination?.next != null) throw new Error('Production domains could not be completely verified.');
    const domains = domainPage.domains.filter(domain => domain.gitBranch == null && domain.customEnvironmentId == null);
    if (!domains.length || domains.some(domain => domain.projectId !== candidate.project || domain.verified !== true || !/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(domain.name))) throw new Error('Production domains do not match the verified project.');
    beforeMutation();
    execute('vercel', ['api', `/v10/projects/${candidate.project}/promote/${candidate.id}?teamId=${team}`, '--method', 'POST'], options);
    for (let attempt = 0; attempt < attempts; attempt++) {
      const project = JSON.parse(execute('vercel', ['api', `/v9/projects/${candidate.project}?teamId=${team}`, '--method', 'GET'], options));
      if (project.id !== candidate.project || project.accountId !== team) throw new Error('Promotion project does not match the verified candidate.');
      const page = JSON.parse(execute('vercel', ['api', `/v1/projects/${candidate.project}/promote/aliases?teamId=${team}&limit=100`, '--method', 'GET'], options));
      if (!Array.isArray(page.aliases) || page.pagination?.next != null || page.aliases.some(alias => !['pending', 'completed', 'failed'].includes(alias.status))) throw new Error('Promotion alias status is invalid or incomplete.');
      if (page.aliases.some(alias => alias.status === 'failed')) throw new Error('Candidate promotion did not succeed.');
      const production = project.targets?.production;
      if (production?.id === candidate.id && production.teamId === team && production.target === 'production' &&
        page.aliases.every(alias => alias.status === 'completed') &&
        domains.every(domain => page.aliases.filter(alias => alias.alias === domain.name && alias.status === 'completed').length === 1)) {
        let mapped = true;
        for (const domain of domains) {
          const alias = JSON.parse(execute('vercel', ['api', `/v4/aliases/${domain.name}?teamId=${team}`, '--method', 'GET'], options));
          if (alias.alias !== domain.name || alias.deploymentId !== candidate.id || alias.projectId !== candidate.project) mapped = false;
        }
        if (mapped) return;
      }
      if (attempt + 1 < attempts) await sleep(intervalMS);
    }
    throw new Error('Candidate promotion did not complete before the deadline.');
  }
  for (const [index, domain] of candidate.domains.entries()) {
    if (!/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(domain)) throw new Error('Candidate alias hostname is invalid.');
    verifyPreviewDomainStaging({ ...candidate, domains: [domain] }, context, candidate.environment, execute, candidate.archive);
    const body = join(candidate.archive, '.vercel', `alias-${index}.json`);
    try {
      writeFileSync(body, JSON.stringify({ alias: domain }), { mode: 0o600, flag: 'wx' });
      let assignmentError;
      beforeMutation();
      try {
        execute('vercel', ['api', `/v2/deployments/${candidate.id}/aliases?teamId=${team}`, '--method', 'POST', '--input', body], options);
      } catch (error) {
        // Assigning an alias already on this deployment can return 409. Only
        // exact readback, never the status alone, makes that retry successful.
        assignmentError = error;
      }
      const alias = JSON.parse(execute('vercel', ['api', `/v4/aliases/${domain}?teamId=${team}`, '--method', 'GET'], options));
      if (alias.alias !== domain || alias.deploymentId !== candidate.id || alias.projectId !== candidate.project) {
        if (assignmentError) throw assignmentError;
        throw new Error('Candidate alias does not point to the verified deployment.');
      }
    } finally {
      rmSync(body, { force: true });
    }
  }
}

export async function deploy({ cwd = process.cwd(), environment = process.env, execute = command, wait = waitForVerification,
  inspect = verificationStatus, verifyImport = verifyPlatformImport,
  verifiedLocally = false, verifiedTrigger = undefined,
} = {}) {
  const context = deploymentContext(environment, { allowPush: true, allowSelfManual: verifiedLocally });
  verifyCheckout(context.sha, { cwd });
  const targets = deploymentTargets(context, environment, { cwd });
  for (const target of targets) {
    const token = target.name === 'appview' ? environment.VERCEL_APPVIEW_TOKEN : environment.VERCEL_WEB_TOKEN;
    if (!token) throw new Error(`A project-scoped token is required for ${target.name}.`);
  }
  const clean = verificationEnvironment(environment);
  const readGit = args => execute('git', args, { cwd, environment: clean, capture: true, timeout: 60_000 });
  assertCurrentBranch(context, readGit);
  // Every Go service runs the accepted container when Docker is available.
  // Development waits for the pilot to pin a new image; Production never releases without a current pin.
  // When TANGLED_DOCKER_AVAILABLE=false (Nixery without Docker), consolidated releases deploy native Vercel Go services.
  const dockerOk = environment.TANGLED_DOCKER_AVAILABLE !== 'false';
  const artifact = context.topology === 'consolidated' && dockerOk ? readContainerArtifact(cwd, environment.TANGLED_INPUT_CONTAINER_ARTIFACT) : null;
  if (context.topology === 'consolidated' && dockerOk) {
    if (artifact) {
      try { readGit(['rev-parse', '--verify', `${artifact.source.commit}^{commit}`]); }
      catch { execute('git', ['fetch', '--no-tags', 'origin', artifact.source.commit], { cwd, environment: clean }); }
    }
    if (!artifact || containerInputChanges(artifact.source.commit, context.sha, readGit)) {
      if (context.branch !== 'dev') throw new Error('Production requires a container pin accepted for the current image inputs.');
      return { version: 1, commit: context.sha, pipeline: context.pipeline, branch: context.branch, skipped: true,
        reason: 'The container pilot for this revision publishes, stages and pins a new image; its pin commit deploys.' };
    }
  }
  // Authenticate the push and its sibling definitions before using release credentials.
  // When running inside the unified ci.yml pipeline right after Step 2 verified this
  // exact commit, Step 1 already verified the running ci.yml pipeline provenance.
  const evidence = verifiedLocally
    ? { complete: true, trigger: verifiedTrigger }
    : context.kind === 'push' ? await inspect(context) : await wait(context, { attempts: 1, intervalMS: 0 });
  const parityOptions = {};
  if (context.branch === 'main') {
    const trigger = evidence?.trigger;
    if (trigger?.$type === pushType) {
      if (typeof trigger.oldSha !== 'string' || !shaPattern.test(trigger.oldSha) || trigger.oldSha.length !== context.sha.length ||
        /^0+$/.test(trigger.oldSha) || trigger.oldSha === context.sha) throw new Error('Protected main push requires a valid, distinct previous commit.');
      parityOptions.pushBase = trigger.oldSha;
    } else if (context.kind === 'manual' && trigger?.$type === manualType) {
      parityOptions.requireDevelopmentAncestry = true;
    } else throw new Error('Production release requires verified protected pipeline evidence.');
  }
  const parityEnvironment = context.github ? { ...environment, TANGLED_REF_NAME: context.branch, TANGLED_SHA: context.sha, TANGLED_PIPELINE_KIND: context.kind } : environment;
  verifyProductionParity(parityEnvironment, cwd, (tool, args) => execute(tool, args, { cwd, environment: clean }), parityOptions);
  assertCurrentBranch(context, readGit);
  let artifactSource;
  if (artifact) {
    if (context.repo !== artifact.repository || environment.VERCEL_ORG_ID !== 'team_bkhdFggoSZpUiLHe0aLuShOR' ||
      environment.VERCEL_WEB_PROJECT_ID !== artifact.development.projectId) throw new Error('Container artifact requires the canonical consolidated project.');
    const remote = readGit(['remote', 'get-url', 'origin']).trim();
    if (!['https://github.com/CountableNewt/the-social-wire', 'https://github.com/CountableNewt/the-social-wire.git', 'git@tangled.org:samclemente.me/the-social-wire', 'https://tangled.org/samclemente.me/the-social-wire',
      'https://knot1.tangled.sh/did:plc:k5ntnrs3u7ttf2zzdod4bdln', 'ssh://git@knot1.tangled.sh/did:plc:k5ntnrs3u7ttf2zzdod4bdln', 'https://knot1.tangled.sh/samclemente.me/the-social-wire', 'https://knot1.tangled.sh/repo/rkbun7berbohe6huwmh2hxurqe'].includes(remote)) throw new Error('Container artifact requires canonical Tangled origin.');
    artifactSource = verifyContainerArtifactSource(artifact, { cwd, readGit });
    if (artifactSource.releaseCommit !== context.sha) throw new Error('Artifact release checkout differs from the verified revision.');
    verifyDevelopmentArtifact(artifact, { ...clean, VERCEL_TOKEN: environment.VERCEL_WEB_TOKEN, VERCEL_ORG_ID: environment.VERCEL_ORG_ID,
      VERCEL_PROJECT_ID: environment.VERCEL_WEB_PROJECT_ID }, execute, cwd);
  }
  for (const target of targets) {
    const token = target.name === 'appview' ? environment.VERCEL_APPVIEW_TOKEN : environment.VERCEL_WEB_TOKEN;
    verifyPreviewDomainStaging(target, context, { ...clean, VERCEL_TOKEN: token, VERCEL_ORG_ID: environment.VERCEL_ORG_ID }, execute, cwd);
  }
  const directory = mkdtempSync(join(tmpdir(), 'social-wire-vercel-'));
  const candidates = [];
  try {
    for (const target of targets) {
      assertCurrentBranch(context, readGit);
      const archive = join(directory, target.name);
      // A private clone preserves actual Tangled Git provenance independently of
      // Vercel's provider compatibility keys, without credentials or caches.
      prepareSourceArchive(cwd, archive, context, clean, execute);
      const rendererEnvironment = { ...clean, APP_ENV: context.appEnv, VERCEL_ENV: context.target, VERCEL_GIT_COMMIT_REF: context.branch };
      if (target.name !== 'web') {
        const entrypoint = target.name === 'consolidated' ? 'scripts/render-vercel-config.ts' : undefined;
        const args = entrypoint ? [entrypoint] : ['--eval', 'import { appViewVercelConfig } from "./services/appview/scripts/vercel-config.ts"; console.log(JSON.stringify(appViewVercelConfig(process.env.APP_ENV, process.env.VERCEL_ENV, process.env.VERCEL_GIT_COMMIT_REF)))'];
        let rendered = execute('bun', args, { cwd: archive, environment: rendererEnvironment, capture: true });
        const configuration = JSON.parse(rendered);
        if (artifact) {
          const { config, wrappers } = applyContainerArtifact(configuration, artifact, context);
          rendered = JSON.stringify(config);
          writeContainerWrappers(archive, wrappers);
        }
        const configRoot = join(archive, target.root);
        writeFileSync(join(configRoot, 'vercel.json'), rendered, { mode: 0o600 });
        rmSync(join(configRoot, 'vercel.ts'), { force: true });
      }
      const link = join(archive, '.vercel'); mkdirSync(link, { recursive: true, mode: 0o700 });
      writeFileSync(join(link, 'project.json'), JSON.stringify({ orgId: environment.VERCEL_ORG_ID, projectId: target.project }), { mode: 0o600 });
      const token = target.name === 'appview' ? environment.VERCEL_APPVIEW_TOKEN : environment.VERCEL_WEB_TOKEN;
      const deployEnvironment = { ...clean, VERCEL_TOKEN: token, VERCEL_ORG_ID: environment.VERCEL_ORG_ID, VERCEL_PROJECT_ID: target.project,
        ...(artifact ? { APP_ENV: context.appEnv, VERCEL_GIT_COMMIT_REF: context.branch, DEPLOY_SCHEMA_INITIALIZATION: 'false' } : {}) };
      const project = JSON.parse(execute('vercel', ['api', `/v9/projects/${target.project}?teamId=${environment.VERCEL_ORG_ID}`, '--method', 'GET'], { cwd: archive, environment: deployEnvironment, capture: true }));
      const expectedRoot = target.root === '.' ? null : target.root;
      if (project.id !== target.project || project.accountId !== environment.VERCEL_ORG_ID || (project.rootDirectory ?? null) !== expectedRoot) throw new Error('Vercel project identity or source root differs from the approved topology.');
      const options = { cwd: archive, environment: deployEnvironment, capture: true };
      let containerOutput, platformImport;
      if (artifact) {
        execute('vercel', ['pull', '--yes', '--environment', context.target, ...(context.branch === 'dev' ? ['--git-branch', 'dev'] : [])], options);
        // Each wrapper reuses the verified software image. Suppress duplicate
        // default BuildKit attestations only for this packaging step; canonical
        // artifact publication and import verification keep their env.
        execute('vercel', ['build', '--environment', context.target], {
          ...options,
          environment: { ...deployEnvironment, BUILDX_NO_DEFAULT_ATTESTATIONS: '1' },
        });
        const outputDirectory = join(archive, '.vercel/output');
        containerOutput = verifyContainerBuildOutput(outputDirectory);
        const handlers = containerHandlers(containerOutput);
        platformImport = verifyImport(containerArtifactReceipt(artifact), handlers, { cwd: archive, environment, releaseSource: artifactSource });
        if (platformImport.platformImportVerified !== true || JSON.stringify(platformImport.platformImages) !== JSON.stringify(handlers)) throw new Error('Platform import did not verify the generated container output.');
        verifyContainerBuildOutput(outputDirectory, platformImport.platformImages);
      }
      if (context.kind === 'push' && !verifiedLocally) await wait(context);
      assertCurrentBranch(context, readGit);
      const output = execute('vercel', [...deploymentArguments(context, target), ...(artifact ? ['--prebuilt', '--archive=tgz', '--env', 'PORT=8081',
        '--meta', `appviewImageSourceCommit=${artifact.source.commit}`, '--meta', `appviewAtcrDigest=${artifact.atcr.digest}`,
        '--meta', `appviewVcrDigest=${artifact.vcr.digest}`] : [])], options);
      const candidate = output.trim().split(/\s+/).at(-1);
      const url = new URL(candidate);
      if (url.protocol !== 'https:' || !url.hostname.endsWith('.vercel.app') || url.pathname !== '/' || url.search || url.hash) throw new Error('Vercel returned an invalid deployment URL.');
      candidates.push({ ...target, url: url.origin, environment: deployEnvironment, archive, ...(artifact ? { artifact, containerOutput, platformImport } : {}) });
    }
    for (const candidate of candidates) candidate.id = verifyCandidate(candidate, context, execute);
    // Do not assign a stale candidate after a newer push arrived during builds.
    assertCurrentBranch(context, readGit);
    for (const candidate of candidates) {
      assertCurrentBranch(context, readGit);
      await activateCandidate(candidate, context, execute, { beforeMutation: () => assertCurrentBranch(context, readGit) });
    }
    return { version: 1, commit: context.sha, pipeline: context.pipeline, verificationPipeline: context.verificationPipeline, branch: context.branch,
      topology: context.topology, deployments: candidates.map(({ name, project, id, url, containerOutput, platformImport }) => ({ name, project, id, url, ...(containerOutput ? { containerOutput, platformImport } : {}) })),
      ...(artifact ? { containerArtifact: { source: artifactSource, atcr: artifact.atcr, vcr: artifact.vcr, development: artifact.development } } : {}) };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // The reusable workflow is invoked only by the same-revision CI required gate.
  const push = process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_EVENT_NAME === 'push';
  if (push && process.env.GITHUB_WORKFLOW_REF !== 'CountableNewt/the-social-wire/.github/workflows/ci.yml@' + process.env.GITHUB_REF)
    throw new Error('Unexpected caller for protected deployment.');
  deploy({ verifiedLocally: push, verifiedTrigger: { $type: pushType, oldSha: process.env.PUSH_BASE } }).then(receipt => console.log(`CI_DEPLOYMENT_RECEIPT ${JSON.stringify(receipt)}`))
    .catch(error => { console.error(`Deployment failed: ${error.message}`); process.exitCode = 1; });
}
