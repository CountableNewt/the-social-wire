import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertCurrentBranch, command, deploymentArguments, prepareSourceArchive } from './tangled-deploy.mjs';
import { acceptedRuntimeLayout } from './schema-runtime.mjs';
import { verifyCheckout } from './tangled-verify.mjs';
import { requestSchemaSchedule, verifySchedule, withMaintenanceRestoration } from './initialize-space-schema.mjs';

// Release-time schema migration. Runs inside the verified protected release only
// when the fingerprint of the revision differs from the one the environment last
// applied. It reuses the guarded task model of the manual workflows: maintenance
// is paused and drained first and always restored, the task deployment stays
// alias-free behind deployment protection, and Production requires Development
// to have applied the identical schema first.

export const team = 'team_bkhdFggoSZpUiLHe0aLuShOR';
export const project = 'prj_LvFeZ9T0TFKITd8TmARy0a0sj8nV';
export const taskSchema = 'scheduling-turso-v2-calendar-mirrors';
export const apiOrigins = { dev: 'https://api.testing.thesocialwire.app', main: 'https://api.thesocialwire.app' };
const domains = { dev: ['testing.thesocialwire.app', 'api.testing.thesocialwire.app'], main: ['thesocialwire.app', 'api.thesocialwire.app'] };
const digestPattern = /^[a-f0-9]{64}$/;
const sha = /^[a-f0-9]{40}$/;
const goImage = 'golang:1.27-bookworm';
const taskPath = '/_internal/schema-initialize';
const parse = raw => JSON.parse(raw);

export function parseDigest(value) {
  if (value === null) return null;
  if (typeof value !== 'string' || !digestPattern.test(value)) throw new Error('Invalid schema fingerprint.');
  return value;
}

/** The applied fingerprint published by the live environment; null before the first fingerprinted migration. */
export async function appliedDigest(origin, request = fetch) {
  const response = await request(new URL('/schemaz', origin), { redirect: 'error', signal: AbortSignal.timeout(15_000), headers: { Accept: 'application/json' } });
  // Releases that predate the endpoint have never recorded a fingerprint.
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Live schema fingerprint is unavailable; migration state cannot be determined.');
  const text = await response.text();
  if (Buffer.byteLength(text) > 4096) throw new Error('Schema fingerprint response is too large.');
  const body = parse(text);
  if (body?.service !== 'appview') throw new Error('Unexpected schema fingerprint response.');
  return parseDigest(body.digest);
}

/** Builds the verified checkout's fingerprint in an isolated toolchain container (or native Go when Docker is unavailable). */
export function expectedDigest(cwd, { execute = command, environment = {} } = {}) {
  const output = environment.TANGLED_DOCKER_AVAILABLE === 'false'
    ? execute('go', ['run', './cmd/schema-digest'], {
      cwd: join(cwd, 'services/appview'),
      environment: { ...environment, CGO_ENABLED: '0', GOFLAGS: '-mod=readonly -buildvcs=false' },
      capture: true,
      timeout: 10 * 60_000,
    })
    : execute('docker', ['run', '--rm', '--platform', 'linux/amd64', '--network', 'bridge',
      '--mount', `type=bind,src=${cwd},dst=/src,readonly`, '-w', '/src/services/appview',
      '-e', 'CGO_ENABLED=0', '-e', 'GOFLAGS=-mod=readonly -buildvcs=false', goImage, 'go', 'run', './cmd/schema-digest'],
    { cwd, environment, capture: true, timeout: 10 * 60_000 });
  const line = output.trim().split('\n').at(-1);
  return parseDigest(parse(line).digest);
}

/** Decides whether this release migrates; Production never migrates ahead of Development. */
export function migrationDecision({ branch, expected, applied, development }) {
  parseDigest(expected);
  if (branch === 'main' && development !== expected) {
    throw new Error('Development has not applied this schema yet. Release the same schema to dev first.');
  }
  return applied === expected ? { required: false, reason: 'schema-unchanged' } : { required: true, reason: applied ? 'schema-changed' : 'fingerprint-missing' };
}

export function taskConfiguration(context, challengeHash, expiresAt) {
  const production = context.branch === 'main';
  if ((production ? context.target !== 'production' || context.appEnv !== 'prod' : context.target !== 'preview' || context.appEnv !== 'dev') ||
    !digestPattern.test(challengeHash) || !Number.isFinite(Date.parse(expiresAt))) throw new Error('Invalid schema task configuration.');
  return {
    $schema: 'https://openapi.vercel.sh/vercel.json', regions: ['sfo1'],
    env: {
      APP_ENV: context.appEnv, RUNTIME_MODE: 'serverless', DATABASE_BACKEND: 'turso', JOBS_RUNNER_MODE: 'external', DEPLOY_SCHEMA_INITIALIZATION: 'false',
      [production ? 'PRODUCTION_SCHEMA_TASK' : 'DEVELOPMENT_SCHEMA_TASK']: 'true', SCHEMA_TASK_CHALLENGE_HASH: challengeHash,
      SCHEMA_TASK_REVISION: context.sha, SCHEMA_TASK_EXPIRES_AT: expiresAt, SCHEDULING_PUBLIC_ORIGIN: apiOrigins[context.branch],
      SOCIAL_DRAFTS_ENABLED: 'true', SOCIAL_DRAFT_STORAGE_BACKEND: 'vercel-blob',
    },
    // Keep the static dispatcher declared so the task deploy cannot delete it.
    schedules: { maintenance: { schedule: production ? '*/15 * * * *' : '0 * * * *', path: '/internal/schedules/maintenance', requestMethod: 'GET', timezone: 'UTC', jitter: 15 } },
    services: { 'schema-initializer': { root: 'services/appview', framework: 'go', entrypoint: 'cmd/schema-initialize/main.go',
      buildCommand: 'go build -trimpath -ldflags="-s -w" -o "$VERCEL_OUTPUT_FILE" ./cmd/schema-initialize',
      functions: { 'cmd/schema-initialize/main.go': { maxDuration: 300, regions: ['sfo1'] } } } },
    rewrites: [{ source: '/(.*)', destination: { service: 'schema-initializer' } }],
  };
}

export function verifyTaskResponse(body, action, context, expected) {
  if (body?.environment !== context.appEnv || body.revision !== context.sha || body.schema !== taskSchema || body.digest !== expected ||
    (action === 'preflight' ? body.ready !== true : body.initialized !== true || body.appliedDigest !== expected)) {
    throw new Error(`Schema task ${action} receipt did not confirm the expected fingerprint.`);
  }
}

export function taskDeploymentURL(raw) {
  const value = new URL(raw);
  if (value.protocol !== 'https:' || value.username || value.password || value.pathname !== '/' || value.search || value.hash ||
    !/^the-social-wire(?:-web)?-[a-z0-9]{6,64}-sam-clemente-s-team\.vercel\.app$/.test(value.hostname)) throw new Error('Invalid unique task deployment origin.');
  return value.origin;
}

function writeArchiveConfiguration(path, config) {
  const remove = directory => {
    for (const item of readdirSync(directory, { withFileTypes: true })) {
      if (['.git', '.vercel'].includes(item.name)) continue;
      const child = join(directory, item.name);
      if (item.isSymbolicLink()) throw new Error('Task archive contains a symbolic link.');
      if (item.isDirectory()) remove(child);
      else if (['vercel.json', 'vercel.ts'].includes(item.name)) rmSync(child);
    }
  };
  remove(path);
  writeFileSync(join(path, 'vercel.json'), JSON.stringify(config), { mode: 0o600, flag: 'wx' });
  mkdirSync(join(path, '.vercel'), { recursive: true });
  writeFileSync(join(path, '.vercel/project.json'), JSON.stringify({ orgId: team, projectId: project }), { mode: 0o600 });
}

/**
 * Migrates the environment for a verified protected release when its schema
 * changed. Returns a receipt; throws (leaving the old release serving) on any
 * failed guard. Maintenance is always restored to its prior state.
 */
export async function migrateReleaseSchema({ context, cwd = process.cwd(), environment = process.env, execute = command, request = fetch,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), now = Date.now, report = receipt => console.log(`RELEASE_SCHEMA_RECOVERY_RECEIPT ${JSON.stringify(receipt)}`),
  digestOf = expectedDigest, readApplied = appliedDigest } = {}) {
  if (context?.topology !== 'consolidated' || !['dev', 'main'].includes(context.branch) || !sha.test(context.sha ?? '') || !environment.VERCEL_WEB_TOKEN) {
    throw new Error('Release schema migration requires the consolidated protected release context.');
  }
  const clean = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'SSH_AUTH_SOCK', 'DOCKER_HOST', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NIX_SSL_CERT_FILE', 'GIT_SSL_CAINFO', 'NODE_EXTRA_CA_CERTS', 'TANGLED_DOCKER_AVAILABLE', 'GOCACHE', 'GOPATH', 'GOTOOLCHAIN'].filter(key => environment[key]).map(key => [key, environment[key]]));
  const readGit = args => execute('git', args, { cwd, environment: clean, capture: true, timeout: 60_000 });
  verifyCheckout(context.sha, { cwd, readGit });
  const expected = digestOf(cwd, { execute, environment: clean });
  const applied = await readApplied(apiOrigins[context.branch], request);
  const development = context.branch === 'main' ? await readApplied(apiOrigins.dev, request) : undefined;
  const decision = migrationDecision({ branch: context.branch, expected, applied, development });
  if (!decision.required) return { environment: context.appEnv, revision: context.sha, digest: expected, migrated: false, reason: decision.reason };

  const end = now() + 28 * 60_000;
  const recovery = { environment: context.appEnv, revision: context.sha, digest: expected, previousDigest: applied, phase: 'verification',
    mutationAttempted: false, mutationConfirmed: false, restorationAttempted: false, restored: false };
  const directory = mkdtempSync(join(tmpdir(), 'social-wire-release-schema-')), control = join(directory, 'control'), archive = join(directory, 'source');
  let candidate;
  try {
    assertCurrentBranch(context, readGit);
    mkdirSync(join(control, '.vercel'), { recursive: true });
    writeFileSync(join(control, '.vercel/project.json'), JSON.stringify({ orgId: team, projectId: project }), { mode: 0o600 });
    const cliEnv = { ...clean, VERCEL_TOKEN: environment.VERCEL_WEB_TOKEN, VERCEL_ORG_ID: team, VERCEL_PROJECT_ID: project };
    const run = (args, options = {}) => execute('vercel', args, { cwd: control, environment: cliEnv, capture: true, timeout: 30_000, ...options });
    const api = (path, method = 'GET') => {
      const output = run(['api', `${path}${path.includes('?') ? '&' : '?'}teamId=${team}`, '--method', method, ...(method === 'DELETE' ? ['--dangerously-skip-permissions'] : [])]);
      return output ? parse(output) : undefined;
    };
    const guardProject = () => {
      const value = api(`/v9/projects/${project}`);
      if (value?.id !== project || value.accountId !== team || value.name !== 'the-social-wire-web' || (value.rootDirectory ?? null) !== null ||
        !['all', 'all_except_custom_domains'].includes(value.ssoProtection?.deploymentType)) throw new Error('Canonical project identity/root/protection did not verify.');
    };
    const aliases = () => domains[context.branch].map(domain => {
      const alias = api(`/v4/aliases/${domain}?projectId=${project}`);
      if (alias?.alias !== domain || alias.projectId !== project || !/^dpl_[A-Za-z0-9]+$/.test(alias.deploymentId ?? '')) throw new Error('Invalid stable alias.');
      return alias;
    });
    recovery.phase = 'project-identity'; guardProject();
    recovery.phase = 'accepted-alias-snapshot';
    const bindings = aliases();
    if (bindings[0].deploymentId !== bindings[1].deploymentId) throw new Error('Stable domains do not share one accepted runtime.');
    const accepted = api(`/v13/deployments/${bindings[0].deploymentId}`);
    if (accepted?.id !== bindings[0].deploymentId || accepted.projectId !== project || accepted.readyState !== 'READY' || !/^[A-Za-z0-9_-]{1,128}$/.test(accepted.creator?.uid ?? '')) {
      throw new Error('Accepted runtime identity did not verify.');
    }
    acceptedRuntimeLayout(accepted.services);
    const guardAliases = () => { guardProject(); if (aliases().some(alias => alias.deploymentId !== accepted.id)) throw new Error('Stable release changed during the schema task.'); };
    const schedules = action => requestSchemaSchedule(action, context, accepted.creator.uid, { token: environment.VERCEL_WEB_TOKEN, request });
    const list = async () => {
      const page = await schedules('list');
      if (!Array.isArray(page.data) || page.cursor != null || page.pagination?.next != null || page.data.length > 1 || page.data.some(item => item.name !== 'maintenance')) throw new Error('Ambiguous maintenance schedule catalog.');
      return page.data;
    };
    const maintenance = {
      snapshot: async () => {
        recovery.phase = 'maintenance-snapshot';
        const values = await list();
        if (values.length !== 1) throw new Error('Maintenance dispatcher missing before the schema task.');
        const value = verifySchedule(values[0], context);
        recovery.maintenance = { scheduleID: value.scheduleId, priorState: value.state, acceptedDeploymentID: accepted.id };
        return value;
      },
      pause: async snapshot => {
        recovery.phase = 'maintenance-pause';
        if (snapshot.state === 'active') verifySchedule(await schedules('disable'), context, true);
        verifySchedule(await schedules('inspect'), context, true);
      },
      restore: async snapshot => {
        recovery.phase = 'maintenance-restore'; recovery.restorationAttempted = true;
        const values = await list();
        if (values.length !== 1) throw new Error('Maintenance dispatcher could not be found for restoration.');
        const current = verifySchedule(values[0], context);
        if (current.state !== snapshot.state) verifySchedule(await schedules(snapshot.state === 'active' ? 'enable' : 'disable'), context, snapshot.state === 'inactive');
        if (verifySchedule(await schedules('inspect'), context).state !== snapshot.state) throw new Error('Maintenance state restoration failed.');
        recovery.restored = true;
      },
    };
    const receipt = await withMaintenanceRestoration(maintenance, async () => {
      recovery.phase = 'source-archive';
      prepareSourceArchive(cwd, archive, context, clean, execute);
      const challenge = randomBytes(32).toString('hex'), challengeHash = createHash('sha256').update(challenge).digest('hex');
      const expiresAt = new Date(now() + 19 * 60_000).toISOString();
      writeArchiveConfiguration(archive, taskConfiguration(context, challengeHash, expiresAt));
      guardAliases(); assertCurrentBranch(context, readGit);
      recovery.phase = 'task-deployment';
      const output = execute('vercel', [...deploymentArguments(context, { project }), '--meta', 'schemaTask=release-schema', '--meta', `schemaTaskChallengeHash=${challengeHash}`],
        { cwd: archive, environment: cliEnv, capture: true, timeout: 8 * 60_000 });
      const url = taskDeploymentURL(output.trim().split(/\s+/).at(-1));
      const deployment = api(`/v13/deployments/${new URL(url).hostname}`);
      const verifyTask = value => {
        const service = value?.services?.[0];
        if (!/^dpl_[A-Za-z0-9]+$/.test(value?.id ?? '') || value.projectId !== project || (value.teamId ?? value.ownerId) !== team || value.readyState !== 'READY' ||
          value.meta?.tangledCommitSha !== context.sha || value.meta?.schemaTask !== 'release-schema' || value.meta?.schemaTaskChallengeHash !== challengeHash ||
          (context.target === 'production' ? value.target !== 'production' : value.target != null && value.target !== 'preview') ||
          value.services?.length !== 1 || service.name !== 'schema-initializer' || service.entrypoint !== 'cmd/schema-initialize/main.go' ||
          Object.keys(service.functions ?? {}).length !== 1) throw new Error('Schema task deployment provenance did not verify.');
      };
      verifyTask(deployment);
      candidate = { id: deployment.id, url };
      const guardTask = () => {
        guardAliases();
        const page = api(`/v2/deployments/${candidate.id}/aliases`);
        if (!Array.isArray(page?.aliases) || page.aliases.length) throw new Error('Schema task must remain alias-free.');
      };
      guardTask();
      recovery.phase = 'protection-check';
      const anonymous = await request(new URL(taskPath, url), { method: 'POST', redirect: 'manual', body: '{}', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15_000) });
      if (![401, 403].includes(anonymous.status)) throw new Error('Deployment protection must deny anonymous task access.');
      // Platform reconciliation of the declared schedule must not reactivate it.
      const afterDeploy = await list();
      if (afterDeploy.length && verifySchedule(afterDeploy[0], context).state === 'active') verifySchedule(await schedules('disable'), context, true);
      recovery.phase = 'maintenance-drain';
      const until = now() + 300_000;
      while (now() < until) await sleep(Math.min(30_000, until - now()));
      guardTask();
      const invoke = action => {
        if (now() + 285_000 >= Math.min(end, Date.parse(expiresAt))) throw new Error('Insufficient schema task lifetime.');
        const path = join(directory, `${action}.json`);
        writeFileSync(path, JSON.stringify({ action, revision: context.sha, challenge }), { mode: 0o600, flag: 'wx' });
        return parse(run(['curl', taskPath, '--deployment', url, '--', '--request', 'POST', '--header', 'Content-Type: application/json', '--data-binary', `@${path}`,
          '--fail', '--silent', '--show-error', '--max-time', '270', '--max-redirs', '0', '--retry', '0'], { timeout: 285_000 }));
      };
      recovery.phase = 'preflight';
      verifyTaskResponse(invoke('preflight'), 'preflight', context, expected);
      guardTask(); assertCurrentBranch(context, readGit); verifyCheckout(context.sha, { cwd, readGit });
      // Exactly one mutation request; an uncertain result is reported, never retried.
      recovery.phase = 'initialize'; recovery.mutationAttempted = true;
      verifyTaskResponse(invoke('initialize'), 'initialize', context, expected);
      recovery.mutationConfirmed = true;
      return { environment: context.appEnv, revision: context.sha, digest: expected, previousDigest: applied, migrated: true, reason: decision.reason };
    });
    return receipt;
  } catch (error) {
    recovery.failedPhase ??= recovery.phase;
    throw new Error(`Release schema migration stopped during ${recovery.failedPhase}; the previous release keeps serving. Inspect RELEASE_SCHEMA_RECOVERY_RECEIPT.`, { cause: error });
  } finally {
    try {
      if (candidate) {
        const cliEnv = { ...clean, VERCEL_TOKEN: environment.VERCEL_WEB_TOKEN, VERCEL_ORG_ID: team, VERCEL_PROJECT_ID: project };
        const cli = args => parse(execute('vercel', ['api', ...args], { cwd: control, environment: cliEnv, capture: true, timeout: 30_000 }));
        // Never delete a deployment that acquired traffic; report it instead.
        const page = cli([`/v2/deployments/${candidate.id}/aliases?teamId=${team}`, '--method', 'GET']);
        if (!Array.isArray(page?.aliases) || page.aliases.length) throw new Error('Aliased task cleanup refused.');
        const deleted = cli([`/v13/deployments/${candidate.id}?teamId=${team}`, '--method', 'DELETE', '--dangerously-skip-permissions']);
        recovery.taskDeleted = deleted?.uid === candidate.id && deleted.state === 'DELETED';
      }
    } catch { recovery.taskDeleted = false; }
    report({ ...recovery, taskDeploymentID: candidate?.id, mutationResultUncertain: recovery.mutationAttempted && !recovery.mutationConfirmed,
      restorationRequired: Boolean(recovery.maintenance) && !recovery.restored });
    rmSync(directory, { recursive: true, force: true });
  }
}
