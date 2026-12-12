import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deploymentContext, deploymentTargets, assertCurrentBranch, prepareSourceArchive, verifyPreviewDomainStaging, deploymentArguments, waitForVerification, command } from './tangled-deploy.mjs';
import { verifyCheckout } from './tangled-verify.mjs';
import { DEVELOPMENT_TEAM_ID, DEVELOPMENT_PROJECT_ID, DevelopmentScheduleError, requestDevelopmentSchedule } from './development-schedules.mjs';

export const team = DEVELOPMENT_TEAM_ID;
export const projectID = DEVELOPMENT_PROJECT_ID;
export const repository = 'did:plc:xghnhpt5boypce72rghkjuzn';
export const workflow = 'initialize-development-schema.yml';
export const schema = 'scheduling-turso-v2-calendar-mirrors';
const task = 'development-schema-initialization';
const projectName = 'the-social-wire-web';
const requiredNames = ['TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN', 'SCHEDULING_TURSO_DATABASE_URL', 'SCHEDULING_TURSO_AUTH_TOKEN',
  'SOCIAL_DRAFT_STORAGE_KEY', 'SCHEDULING_STORAGE_KEY', 'BLOB_READ_WRITE_TOKEN', 'JOBS_SECRET', 'CRON_SECRET', 'PDS_ATTESTATION_RECEIPT_SECRET',
  'APP_ENV', 'RUNTIME_MODE', 'DATABASE_BACKEND', 'JOBS_RUNNER_MODE', 'DEVELOPMENT_SCHEMA_TASK', 'SCHEMA_TASK_CHALLENGE_HASH', 'SCHEMA_TASK_REVISION', 'SCHEMA_TASK_EXPIRES_AT'];

function json(raw, label) { try { return JSON.parse(raw); } catch { throw new Error(`Invalid ${label} JSON response.`); } }
class InitializationDiagnostic extends Error {
  constructor(step, error) {
    super(`Initialization guard failed: ${step}.`);
    this.step = step;
    if (error instanceof DevelopmentScheduleError) this.commandFailure = error.safeFailure;
    const commandFailure = /^vercel (?:api|schedules) failed \(exit ([0-9]+|unknown), code ([A-Z0-9_]+|unavailable)\); deployment stopped\.$/.exec(error?.message ?? '');
    if (commandFailure) this.commandFailure = { exitStatus: commandFailure[1], code: commandFailure[2] };
  }
}
async function diagnosticStep(step, operation) {
  try { return await operation(); } catch (error) { throw new InitializationDiagnostic(step, error); }
}
export function schemaTaskContext(environment) {
  const context = deploymentContext(environment);
  if (context.branch !== 'dev' || context.target !== 'preview' || context.topology !== 'consolidated' || context.repo !== repository ||
    environment.CI !== 'true' || environment.TANGLED_SCHEMA_TASK_WORKFLOW !== workflow ||
    environment.VERCEL_ORG_ID !== team || environment.VERCEL_WEB_PROJECT_ID !== projectID || !environment.VERCEL_WEB_TOKEN ||
    !/^[a-f0-9]{40}$/.test(context.sha)) throw new Error('Schema initialization requires the canonical protected Development CI workflow.');
  return context;
}

export function verifyProject(project) {
  if (project?.id !== projectID || project.accountId !== team || project.name !== projectName || (project.rootDirectory ?? null) !== null ||
    !['all', 'all_except_custom_domains'].includes(project.ssoProtection?.deploymentType)) throw new Error('Canonical project identity, root, or deployment protection is invalid.');
}

export function schemaTaskConfiguration(context, challengeHash, expiresAt) {
  if (context.branch !== 'dev' || context.appEnv !== 'dev' || context.target !== 'preview' || !/^[a-f0-9]{64}$/.test(challengeHash) ||
    !Number.isFinite(Date.parse(expiresAt))) throw new Error('Invalid Development schema task configuration.');
  return {
    $schema: 'https://openapi.vercel.sh/vercel.json', regions: ['sfo1'],
    env: { APP_ENV: 'dev', RUNTIME_MODE: 'serverless', DATABASE_BACKEND: 'turso', JOBS_RUNNER_MODE: 'external',
      DEPLOY_SCHEMA_INITIALIZATION: 'false', DEVELOPMENT_SCHEMA_TASK: 'true', SCHEMA_TASK_CHALLENGE_HASH: challengeHash,
      SCHEMA_TASK_REVISION: context.sha, SCHEMA_TASK_EXPIRES_AT: expiresAt, SCHEDULING_PUBLIC_ORIGIN: 'https://api.testing.thesocialwire.app',
      SOCIAL_DRAFTS_ENABLED: 'true', SOCIAL_DRAFT_STORAGE_BACKEND: 'vercel-blob' },
    services: { 'schema-initializer': { root: 'services/appview', framework: 'go', entrypoint: 'cmd/schema-initialize/main.go',
      buildCommand: 'go build -trimpath -ldflags="-s -w" -o "$VERCEL_OUTPUT_FILE" ./cmd/schema-initialize',
      functions: { 'cmd/schema-initialize/main.go': { maxDuration: 300, regions: ['sfo1'] } } } },
    rewrites: [{ source: '/(.*)', destination: { service: 'schema-initializer' } }],
  };
}

export function uniqueDeploymentURL(raw) {
  let url; try { url = new URL(raw); } catch { throw new Error('Invalid task deployment URL.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
    !/^the-social-wire(?:-web)?-[a-z0-9]{6,64}-sam-clemente-s-team\.vercel\.app$/.test(url.hostname)) throw new Error('Task must use its unique canonical Vercel deployment URL.');
  return url.origin;
}

export function verifyTaskDeployment(deployment, url, context, challengeHash, { ready = true } = {}) {
  uniqueDeploymentURL(url);
  const meta = deployment?.meta;
  if (!/^dpl_[A-Za-z0-9]+$/.test(deployment?.id ?? '') || deployment.url !== new URL(url).hostname || deployment.projectId !== projectID ||
    (deployment.teamId ?? deployment.ownerId) !== team || (ready && deployment.readyState !== 'READY') ||
    (deployment.target != null && deployment.target !== 'preview') ||
    (deployment.gitMetadata?.commitRef ?? meta?.gitCommitRef) !== 'dev' || (deployment.gitMetadata?.commitSha ?? meta?.gitCommitSha) !== context.sha ||
    meta?.tangledCommitSha !== context.sha || meta?.tangledPipelineId !== context.pipeline || meta?.tangledVerificationPipelineId !== context.verificationPipeline ||
    meta?.githubDeployment !== '1' || meta?.githubCommitRef !== 'dev' || meta?.schemaTask !== task || meta?.schemaTaskChallengeHash !== challengeHash ||
    !Array.isArray(deployment.alias) || deployment.alias.length !== 0) throw new Error('Schema task deployment identity, provenance, or alias isolation is invalid.');
  if (ready) {
    const attached = new Set(Array.isArray(deployment.env) ? deployment.env.filter(value => typeof value === 'string') : []);
    if (requiredNames.some(name => !attached.has(name))) throw new Error('Schema task is missing required attached runtime variable names.');
    const services = deployment.services;
    const only = services?.[0];
    if (!Array.isArray(services) || services.length !== 1 || only.name !== 'schema-initializer' || only.root !== 'services/appview' ||
      only.framework !== 'go' || only.entrypoint !== 'cmd/schema-initialize/main.go' || Object.keys(only.functions ?? {}).length !== 1 ||
      only.functions?.['cmd/schema-initialize/main.go']?.maxDuration !== 300) throw new Error('Task deployment must contain only the bounded initializer Go service.');
  }
  return deployment.id;
}

export function verifyTaskResponse(body, action, context) {
  if (body?.environment !== 'dev' || body.revision !== context.sha || body.schema !== schema || body[action === 'preflight' ? 'ready' : 'initialized'] !== true) throw new Error(`Schema task ${action} response does not match the verified Development revision.`);
}

export async function verifyInitializationWorkflow(context, request = fetch) {
  const url = new URL('/xrpc/org.tangled.ci.getPipeline', context.spindle);
  url.searchParams.set('repo', context.repo); url.searchParams.set('pipeline', context.pipeline);
  const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error('Cannot verify the schema initialization workflow.');
  const raw = await response.text();
  if (Buffer.byteLength(raw) > 1024 * 1024) throw new Error('Initialization pipeline response is too large.');
  const pipeline = json(raw, 'initialization pipeline');
  const matches = pipeline.workflows?.filter(value => value.id === workflow) ?? [];
  const source = matches[0]?.definition?.source;
  if (pipeline.id !== context.pipeline || pipeline.repo !== context.repo || pipeline.commit !== context.sha ||
    pipeline.trigger?.$type !== 'org.tangled.ci.trigger.manual' || pipeline.trigger?.repo !== context.repo ||
    pipeline.trigger?.ref !== 'refs/heads/dev' || pipeline.trigger?.commit !== context.sha ||
    matches.length !== 1 || matches[0].status !== 'running' || matches[0].definition?.id !== workflow ||
    source?.$type !== 'org.tangled.ci.defs#fileSource' || source.repo !== context.repo || source.commit !== context.sha ||
    source.path !== `.tangled/workflows/${workflow}`) throw new Error('Initialization must execute in its exact running protected CI workflow.');
}

export function writeTaskArchive(archive, config) {
  function removeConfigurations(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (['.git', '.vercel'].includes(entry.name)) continue;
      const path = join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error('Schema task source archive cannot contain symbolic links.');
      if (entry.isDirectory()) removeConfigurations(path);
      else if (entry.name === 'vercel.json' || entry.name === 'vercel.ts') rmSync(path);
    }
  }
  removeConfigurations(archive);
  if (!existsSync(join(archive, 'services/appview/cmd/schema-initialize/main.go'))) throw new Error('Verified schema initializer source is missing.');
  writeFileSync(join(archive, 'vercel.json'), `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  mkdirSync(join(archive, '.vercel'), { recursive: true, mode: 0o700 });
  writeFileSync(join(archive, '.vercel/project.json'), JSON.stringify({ orgId: team, projectId: projectID }), { mode: 0o600, flag: 'wx' });
}

export function verifyOldDevelopmentRuntime(deployment) {
  const branch = deployment?.gitMetadata?.commitRef ?? deployment?.meta?.gitCommitRef;
  const commit = deployment?.gitMetadata?.commitSha ?? deployment?.meta?.gitCommitSha;
  if (!/^dpl_[A-Za-z0-9]+$/.test(deployment?.id ?? '') || deployment.projectId !== projectID ||
    (deployment.teamId ?? deployment.ownerId) !== team || deployment.readyState !== 'READY' ||
    (deployment.target != null && deployment.target !== 'preview') || branch !== 'dev' || !/^[a-f0-9]{40}$/.test(commit ?? '') ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(deployment.creator?.uid ?? '') || !Array.isArray(deployment.services)) throw new Error('Old Development runtime identity is not verified.');
  const services = deployment.services.filter(service => service.name !== 'web');
  const names = ['reader', 'publishing', 'scheduling', 'analytics', 'integrations', 'maintenance'];
  if (services.length !== names.length || names.some(name => services.filter(service => service.name === name).length !== 1) ||
    services.some(service => service.root !== 'services/appview' || !service.entrypoint ||
      !service.functions || Object.keys(service.functions).length !== 1 || service.functions[service.entrypoint]?.maxDuration !== 300) ||
    services.filter(service => service.name === 'maintenance' || service.name === 'scheduling').some(service =>
      service.framework !== 'go' || service.entrypoint !== `cmd/${service.name}/main.go`)) throw new Error('Old Development function duration limits must all be exactly 300 seconds.');
  return { deploymentID: deployment.id, creatorUID: deployment.creator.uid };
}

export function verifyMaintenanceSchedule(schedule, { inactive = false } = {}) {
  const value = schedule?.schedule ?? schedule;
  if (value?.name !== 'maintenance' || value.ownerId !== team || value.projectId !== projectID || value.namespace !== 'default' ||
    typeof value.scheduleId !== 'string' || !value.scheduleId || value.source !== 'static' || value.timezone !== 'UTC' ||
    value.expression?.type !== 'cron' || value.expression.cron !== '0 * * * *' || value.jitter !== 15 ||
    value.target?.type !== 'path' || value.target.path !== '/internal/schedules/maintenance' || value.target.requestMethod !== 'GET' ||
    !['active', 'inactive'].includes(value.state) || (inactive && value.state !== 'inactive')) throw new Error('Only the exact hourly Development maintenance dispatcher may be paused.');
  return value;
}

export function stableDevelopmentAliases(api) {
  return ['testing.thesocialwire.app', 'api.testing.thesocialwire.app'].map(domain => {
    const alias = api(`/v4/aliases/${domain}?projectId=${projectID}`);
    if (alias.alias !== domain || alias.projectId !== projectID || !/^dpl_[A-Za-z0-9]+$/.test(alias.deploymentId ?? '')) throw new Error('Stable Development alias provenance is invalid.');
    return alias;
  });
}

/** Schedules history has no active-invocation API. Drain uses the verified 300s runtime bound. */
export function developmentMaintenance({ api, scheduleRequest, now, sleep, deadline }) {
  let identity;
  const aliases = () => stableDevelopmentAliases(api);
  const assertStableAliases = () => {
    if (!identity || aliases().some(alias => alias.deploymentId !== identity.deploymentID)) throw new Error('Stable Development aliases changed during the schema task.');
  };
  const schedule = action => scheduleRequest(action, identity.creatorUID);
  const removed = async () => {
    const page = await schedule('list');
    if (!Array.isArray(page.data) || page.cursor != null || page.pagination?.next != null || page.data.some(value => value.name === 'maintenance')) throw new Error('Cron-free task deployment has not removed the Development dispatcher.');
  };
  return {
    snapshot: async () => {
      const bindings = await diagnosticStep('maintenance-alias-snapshot', aliases);
      await diagnosticStep('maintenance-alias-consistency', () => {
        if (bindings[0].deploymentId !== bindings[1].deploymentId) throw new Error('Development aliases must reference one accepted runtime.');
      });
      const runtime = await diagnosticStep('maintenance-runtime-read', () => api(`/v13/deployments/${bindings[0].deploymentId}`));
      identity = await diagnosticStep('maintenance-runtime-identity-and-duration', () => verifyOldDevelopmentRuntime(runtime));
      const inspected = await diagnosticStep('maintenance-inspect-request', () => schedule('inspect'));
      const before = await diagnosticStep('maintenance-inspect-policy', () => verifyMaintenanceSchedule(inspected));
      const page = await diagnosticStep('maintenance-list-request', () => schedule('list'));
      await diagnosticStep('maintenance-list-policy', () => {
        if (!Array.isArray(page.data) || page.cursor != null || page.pagination?.next != null || page.data.length !== 1 || page.data[0].scheduleId !== before.scheduleId) throw new Error('Development must contain only its known maintenance dispatcher before initialization.');
      });
      if (deadline - now() < 10 * 60_000) throw new Error('Insufficient CI deadline to pause and drain Development maintenance.');
      const disabled = before.state === 'active'
        ? verifyMaintenanceSchedule(await diagnosticStep('maintenance-disable-request', () => schedule('disable')), { inactive: true }) : before;
      const readback = verifyMaintenanceSchedule(await diagnosticStep('maintenance-paused-readback', () => schedule('inspect')), { inactive: true });
      if (disabled.scheduleId !== before.scheduleId || readback.scheduleId !== before.scheduleId) throw new Error('Development dispatcher identity changed while pausing.');
      return { ...identity, scheduleID: before.scheduleId, expression: '0 * * * *', path: '/internal/schedules/maintenance', namespace: 'default', state: 'inactive', previousState: before.state };
    },
    drain: async ({ dispatcher, deployment }) => {
      if (!identity || dispatcher.creatorUID !== identity.creatorUID || deployment.creator?.uid !== identity.creatorUID) throw new Error('Task must use the accepted Development dispatcher creator track.');
      assertStableAliases(); await removed();
      if (deadline - now() < 300_000 + 285_000) throw new Error('Insufficient CI deadline for the full maintenance drain and initialization.');
      const until = now() + 300_000;
      while (now() < until) await sleep(Math.min(30_000, until - now()));
      assertStableAliases(); await removed();
      return true;
    },
    assertStableAliases,
  };
}

/** This entry point is manual CI only. It never downloads Vercel runtime secrets. */
export async function initializeDevelopmentSchema({ cwd = process.cwd(), environment = process.env, execute = command, request = fetch,
  wait = waitForVerification, verifyWorkflow = verifyInitializationWorkflow, prepare = prepareSourceArchive,
  checkout, now = () => Date.now(), nonce = () => randomBytes(32).toString('hex'),
  maintenance, scheduleRequest, report = event => console.log(JSON.stringify(event)), sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), createDirectory = () => mkdtempSync(join(tmpdir(), 'social-wire-dev-schema-')),
  removeDirectory = path => rmSync(path, { recursive: true, force: true }),
} = {}) {
  const context = schemaTaskContext(environment);
  const deadline = now() + 15 * 60_000;
  const clean = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'SSH_AUTH_SOCK'].filter(key => environment[key]).map(key => [key, environment[key]]));
  const readGit = args => execute('git', args, { cwd, environment: clean, capture: true, timeout: 60_000 });
  const verifySource = checkout ?? (sha => verifyCheckout(sha, { cwd, readGit }));
  const before = verifySource(context.sha);
  const remote = readGit(['remote', 'get-url', 'origin']).trim();
  if (!['git@tangled.org:samclemente.me/the-social-wire', 'https://tangled.org/samclemente.me/the-social-wire',
    `https://knot.samclemente.me/${repository}`, `ssh://git@knot.samclemente.me/${repository}`, 'https://knot.samclemente.me/samclemente.me/the-social-wire', 'https://knot.samclemente.me/repo/6zi47dofq7spv7umyd6tyaqubq'].includes(remote)) throw new Error('Canonical Tangled source is required.');
  assertCurrentBranch(context, readGit);
  await wait(context, { attempts: 1, intervalMS: 0 });
  await verifyWorkflow(context, request);
  const [target] = deploymentTargets(context, environment, { cwd });
  const cliEnvironment = { ...clean, VERCEL_TOKEN: environment.VERCEL_WEB_TOKEN, VERCEL_ORG_ID: team, VERCEL_PROJECT_ID: projectID };
  const api = (path, method = 'GET', options = {}) => {
    const raw = execute('vercel', ['api', `${path}${path.includes('?') ? '&' : '?'}teamId=${team}`, '--method', method, ...(method === 'DELETE' ? ['--dangerously-skip-permissions'] : [])], { cwd, environment: cliEnvironment, capture: true, timeout: 30_000, ...options });
    return method === 'DELETE' && !raw ? undefined : json(raw, 'Vercel');
  };
  const guardProject = () => verifyProject(api(`/v9/projects/${projectID}`));
  const guardDomains = () => verifyPreviewDomainStaging(target, context, cliEnvironment, execute, cwd);
  const guardTaskAliases = id => {
    // Deployment.alias can omit custom aliases; inspect the actual complete list.
    const actual = api(`/v2/deployments/${id}/aliases`);
    if (!Array.isArray(actual?.aliases) || actual.aliases.length !== 0) throw new Error('Task deployment has actual aliases; mutation or cleanup refused.');
  };
  guardProject(); guardDomains();
  let controller, dispatcher, directory, candidate, observedCandidate, initialized = false, maintenancePaused = false, deleted = false;
  let phase = 'maintenance-pause';
  const publicState = () => ({ phase, initialized, maintenancePaused: maintenancePaused || dispatcher?.state === 'inactive', restorationRequired: true,
    environment: 'dev', revision: context.sha, pipeline: context.pipeline,
    deployment: candidate ? { id: candidate.id, url: candidate.url, deleted } : observedCandidate,
    maintenancePauseUncertain: !dispatcher && phase === 'maintenance-pause',
    dispatcher: dispatcher ? { deploymentID: dispatcher.deploymentID, creatorUID: dispatcher.creatorUID, scheduleID: dispatcher.scheduleID, state: dispatcher.state, previousState: dispatcher.previousState } : undefined });
  const guardPointers = () => {
    if (!dispatcher?.deploymentID || stableDevelopmentAliases(api).some(alias => alias.deploymentId !== dispatcher.deploymentID)) throw new Error('Stable Development alias pointers changed during the schema task.');
  };
  try {
    directory = createDirectory(); chmodSync(directory, 0o700);
    controller = maintenance ?? developmentMaintenance({ api, scheduleRequest: scheduleRequest ?? ((action, creatorUID) => requestDevelopmentSchedule(action, creatorUID, { token: cliEnvironment.VERCEL_TOKEN, request })), now, sleep, deadline });
    dispatcher = await controller.snapshot({ context, api, request });
    report({ ...publicState(), phase: 'maintenance-paused' });
    const archive = join(directory, 'source');
    prepare(cwd, archive, context, clean, execute);
    const challenge = nonce();
    if (!/^[a-f0-9]{64}$/.test(challenge)) throw new Error('Invalid initialization challenge.');
    const challengeHash = createHash('sha256').update(challenge).digest('hex');
    const expiresAt = new Date(now() + 19 * 60_000).toISOString();
    writeTaskArchive(archive, schemaTaskConfiguration(context, challengeHash, expiresAt));
    assertCurrentBranch(context, readGit); guardProject(); guardDomains(); guardPointers();
    phase = 'task-deployment';
    const args = [...deploymentArguments(context, target), '--meta', `schemaTask=${task}`, '--meta', `schemaTaskChallengeHash=${challengeHash}`];
    const deployTimeout = deadline - now() - 300_000 - 285_000 - 45_000;
    if (deployTimeout < 60_000) throw new Error('Insufficient CI deadline to deploy, drain, and initialize safely.');
    const output = execute('vercel', args, { cwd: archive, environment: cliEnvironment, capture: true, timeout: deployTimeout });
    const url = uniqueDeploymentURL(output.trim().split(/\s+/).at(-1));
    observedCandidate = { url };
    phase = 'task-verification';
    const readDeployment = () => api(`/v13/deployments/${new URL(url).hostname}`);
    const deployment = readDeployment();
    if (/^dpl_[A-Za-z0-9]+$/.test(deployment?.id ?? '')) observedCandidate.id = deployment.id;
    const id = verifyTaskDeployment(deployment, url, context, challengeHash);
    candidate = { id, url, challengeHash, readDeployment };
    guardProject(); guardDomains(); guardPointers(); guardTaskAliases(id); assertCurrentBranch(context, readGit);
    phase = 'protection-check';
    const anonymous = await request(new URL('/_internal/schema-initialize', url), { method: 'POST', redirect: 'manual', body: '{}', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15_000) });
    if (![401, 403].includes(anonymous.status)) throw new Error('Anonymous access must be blocked by Vercel deployment protection.');
    phase = 'maintenance-drain';
    maintenancePaused = await controller.drain({ context, api, request, dispatcher, deployment });
    if (maintenancePaused !== true) throw new Error('Development maintenance pause and drain were not verified.');
    report({ ...publicState(), phase: 'bounded-drain-complete', drainWaitSeconds: 300 });
    const invoke = action => {
      if (now() >= Date.parse(expiresAt)) throw new Error('Schema task expired before invocation.');
      const timeout = action === 'initialize' ? 285_000 : 75_000;
      if (Math.min(deadline, Date.parse(expiresAt)) - now() < timeout) throw new Error('Insufficient task lifetime for this initialization request.');
      const body = join(directory, `${action}.json`);
      writeFileSync(body, JSON.stringify({ action, revision: context.sha, challenge }), { mode: 0o600, flag: 'wx' });
      return json(execute('vercel', ['curl', '/_internal/schema-initialize', '--deployment', url, '--', '--request', 'POST', '--header', 'Content-Type: application/json',
        '--data-binary', `@${body}`, '--fail', '--silent', '--show-error', '--max-time', action === 'initialize' ? '270' : '60', '--max-redirs', '0', '--retry', '0'],
      { cwd: archive, environment: cliEnvironment, capture: true, timeout }), 'schema task');
    };
    phase = 'preflight';
    verifyTaskResponse(invoke('preflight'), 'preflight', context);
    assertCurrentBranch(context, readGit); guardProject(); guardDomains(); guardPointers(); guardTaskAliases(id);
    verifyTaskDeployment(readDeployment(), url, context, challengeHash);
    const after = verifySource(context.sha);
    if (before.commit !== after.commit || before.tree !== after.tree) throw new Error('Verified source changed before initialization.');
    // Exactly one mutation request; an uncertain result requires explicit operator inspection.
    phase = 'initialize';
    verifyTaskResponse(invoke('initialize'), 'initialize', context);
    initialized = true;
    phase = 'post-initialize-verification';
    guardDomains(); guardProject(); guardPointers(); assertCurrentBranch(context, readGit);
    return { initialized, environment: 'dev', revision: context.sha, schema, expiresAt,
      deployment: { id, url, deleted: true }, maintenancePaused, drainWaitSeconds: 300, restorationRequired: true,
      restoreMaintenanceState: dispatcher.previousState, drainMethod: 'verified-300-second-runtime-bound-after-static-dispatcher-removal', dispatcher };
  } catch (error) {
    report({ ...publicState(), failed: true, mutationResultUncertain: phase === 'initialize' && !initialized,
      ...(error instanceof InitializationDiagnostic ? { guard: error.step, commandFailure: error.commandFailure } : {}) });
    throw new Error(`Development schema task stopped during ${phase}; restore Development maintenance after inspection.`);
  } finally {
    try {
      if (candidate) {
        guardProject(); guardDomains();
        if (stableDevelopmentAliases(api).some(alias => alias.deploymentId === candidate.id)) throw new Error('Task acquired a stable Development alias; cleanup refused.');
        guardTaskAliases(candidate.id);
        const actual = candidate.readDeployment();
        if (verifyTaskDeployment(actual, candidate.url, context, candidate.challengeHash, { ready: false }) !== candidate.id) throw new Error('Task deployment identity changed; cleanup refused.');
        const receipt = api(`/v13/deployments/${candidate.id}`, 'DELETE');
        if (receipt?.uid !== candidate.id || receipt.state !== 'DELETED') throw new Error('Task deletion receipt does not match the owned deployment.');
        deleted = true;
      }
    } catch {
      report({ ...publicState(), phase: 'cleanup', failed: true });
      throw new Error('Task deployment cleanup could not be verified; the expiring handler remains protected.');
    } finally { if (directory) removeDirectory(directory); }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  initializeDevelopmentSchema().then(receipt => console.log(JSON.stringify(receipt))).catch(() => {
    console.error('Development schema initialization stopped. No automatic mutation retry was attempted; inspect the protected task and restore Development maintenance.');
    process.exitCode = 1;
  });
}
