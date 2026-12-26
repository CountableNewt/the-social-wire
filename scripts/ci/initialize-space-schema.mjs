import { verifyRun } from './github-runs.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertCurrentBranch, command, deploymentArguments, deploymentContext, prepareSourceArchive, waitForVerification, verifyPreviewDomainStaging } from './tangled-deploy.mjs';
import { acceptedRuntimeLayout } from './schema-runtime.mjs';
import { verifyCheckout } from './tangled-verify.mjs';

export const schema = 'appview-spaces-v2-article-fence';
export const workflow = 'initialize-space-schema.yml';
export const marketWorkflow = 'initialize-market-schema.yml';
const marketSchema = 'market-data-cache-v1';
export const team = 'team_bkhdFggoSZpUiLHe0aLuShOR';
export const project = 'prj_LvFeZ9T0TFKITd8TmARy0a0sj8nV';
export const repo = 'did:plc:k5ntnrs3u7ttf2zzdod4bdln';
// Bind the complete Go implementation/dependency tree and every transitive CI helper.
export const sourceFiles = ['services/appview', 'scripts/ci'];
const sha = /^[a-f0-9]{40}$/;
const digest = value => createHash('sha256').update(value).digest('hex');
const parse = raw => JSON.parse(raw);
const maximumBytes = 2 * 1024 * 1024;
const knownCodes = new Set(['bad_request', 'forbidden', 'not_found', 'rate_limited', 'feature_blocked', 'service_unavailable', 'static_schedule', 'schedule_already_active']);

export class SchemaScheduleError extends Error {
  constructor(category, status, code) {
    super('Schema schedule request failed.');
    this.name = 'SchemaScheduleError';
    this.safeFailure = { category, ...(Number.isInteger(status) && { status }), ...(knownCodes.has(code) && { code }) };
  }
}

async function boundedJSON(response) {
  const length = response.headers.get('content-length');
  if (length && Number(length) > maximumBytes) {
    await response.body?.cancel().catch(() => {});
    throw new SchemaScheduleError('response-too-large');
  }
  const reader = response.body?.getReader();
  if (!reader) throw new SchemaScheduleError('invalid-response');
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximumBytes) {
        await reader.cancel().catch(() => {});
        throw new SchemaScheduleError('response-too-large');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let value;
  try { value = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new SchemaScheduleError('invalid-response'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SchemaScheduleError('invalid-response');
  return value;
}

/** Fixed provider/track bindings match Vercel's SchedulesClient request API. */
export async function requestSchemaSchedule(action, context, creatorUID, { token, request = fetch } = {}) {
  const production = context?.branch === 'main' && context.target === 'production';
  const development = context?.branch === 'dev' && context.target === 'preview';
  if ((!production && !development) || !['inspect', 'list', 'disable', 'enable'].includes(action)
    || typeof creatorUID !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(creatorUID)
    || typeof token !== 'string' || !token.trim() || /[\r\n]/.test(token)) throw new SchemaScheduleError('invalid-configuration');
  const path = action === 'list' ? '/v1/schedules' : `/v1/schedules/maintenance${['disable', 'enable'].includes(action) ? `/${action}` : ''}`;
  const url = new URL(path, 'https://vercel-schedules.com');
  const track = production ? { env: 'production' } : { branch: 'dev', user: creatorUID };
  for (const [key, value] of Object.entries({ teamId: team, projectId: project, namespace: 'default', ...track })) url.searchParams.set(key, value);
  if (action === 'list') url.searchParams.set('limit', '100');
  try {
    const response = await request(url, { method: ['disable', 'enable'].includes(action) ? 'POST' : 'GET', redirect: 'error',
      headers: { Authorization: `Bearer ${token}`, 'x-vss-client': 'cli' }, signal: AbortSignal.timeout(30_000) });
    if (response.status !== 200) {
      let code; try { code = (await boundedJSON(response)).error?.code; } catch { /* Provider payloads are never exposed. */ }
      throw new SchemaScheduleError('http-error', response.status, code);
    }
    return await boundedJSON(response);
  } catch (error) {
    if (error instanceof SchemaScheduleError) throw error;
    throw new SchemaScheduleError(error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'request-timeout' : 'request-failed');
  }
}
function safeTaskFailure(error) {
  if (error instanceof SchemaScheduleError) return error.safeFailure;
  const command = /^(vercel|git) (api|curl|deploy|redeploy|clone|checkout|update-ref|symbolic-ref|remote|fetch|rev-parse|status|ls-remote) failed \(exit ([0-9]+|unknown), code ([A-Z0-9_]+|unavailable)\); deployment stopped\.$/.exec(error?.message ?? '');
  if (command) return { category: 'cli-command-failed', command: `${command[1]} ${command[2]}`, exitStatus: command[3], code: command[4] };
  const systemCodes = new Set(['ENOENT', 'EACCES', 'EPERM', 'ENOTDIR', 'ELOOP', 'ENOSPC', 'EPIPE', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH']);
  if (systemCodes.has(error?.code)) return { category: 'filesystem-or-system-failed', code: error.code };
  if (error?.message === 'Task archive contains a symbolic link.') return { category: 'source-archive-symlink' };
  return { category: 'guard-or-operation-failed' };
}

export function schemaContext(env) {
  const value = deploymentContext(env);
  if (env.CI !== 'true' || ![workflow, marketWorkflow].includes(env.TANGLED_SCHEMA_TASK_WORKFLOW) || value.repo !== repo || value.topology !== 'consolidated' || env.VERCEL_ORG_ID !== team || env.VERCEL_WEB_PROJECT_ID !== project || !env.VERCEL_WEB_TOKEN || !sha.test(value.sha) || !/^[a-f0-9]{64}$/.test(env.TANGLED_INPUT_APPVIEW_DATABASE_ORIGIN_SHA256 ?? '')) throw new Error('Canonical manual schema workflow and retained database fingerprint are required.');
  if (value.branch === 'main' && !/^[A-Za-z0-9._~-]{1,128}$/.test(env.TANGLED_INPUT_DEVELOPMENT_SCHEMA_PIPELINE_ID ?? '')) throw new Error('Production requires a successful Development schema workflow.');
  return { ...value, workflow: env.TANGLED_SCHEMA_TASK_WORKFLOW, schema: env.TANGLED_SCHEMA_TASK_WORKFLOW === marketWorkflow ? marketSchema : schema, developmentPipeline: env.TANGLED_INPUT_DEVELOPMENT_SCHEMA_PIPELINE_ID };
}
export function verifyWorkflow(pipeline, context, status, branch = context.branch, commit = context.sha) {
  const id = branch === context.branch && status === 'running' ? context.pipeline : pipeline?.id;
  const workflow = context.workflow;
  const matches = pipeline?.workflows?.filter(item => item.id === workflow) ?? [];
  const item = matches[0], source = item?.definition?.source;
  if (!pipeline || pipeline.id !== id || pipeline.repo !== repo || pipeline.commit !== commit || pipeline.trigger?.$type !== 'org.tangled.ci.trigger.manual' || pipeline.trigger.repo !== repo || pipeline.trigger.ref !== `refs/heads/${branch}` || pipeline.trigger.commit !== commit || matches.length !== 1 || item.status !== status || item.definition.id !== workflow || source?.$type !== 'org.tangled.ci.defs#fileSource' || source.repo !== repo || source.commit !== commit || source.path !== `.tangled/workflows/${workflow}`) throw new Error('Schema workflow identity/provenance did not verify.');
}
export function verifyDevelopmentReceipt(pipeline, context, readGit) {
  if (pipeline?.id !== context.developmentPipeline || !sha.test(pipeline?.commit ?? '')) throw new Error('Invalid Development revision.');
  verifyWorkflow(pipeline, context, 'success', 'dev', pipeline.commit);
  return verifyDevelopmentFiles(pipeline, context, readGit);
}
function verifyDevelopmentFiles(pipeline, context, readGit) {
  try { readGit(['cat-file', '-e', `${pipeline.commit}^{commit}`]); }
  catch {
    const remote = readGit(['remote', 'get-url', 'origin']).trim();
    if (!['https://github.com/CountableNewt/the-social-wire', 'https://github.com/CountableNewt/the-social-wire.git', 'git@tangled.org:samclemente.me/the-social-wire', 'https://tangled.org/samclemente.me/the-social-wire', `https://knot1.tangled.sh/${repo}`, `ssh://git@knot1.tangled.sh/${repo}`, 'https://knot1.tangled.sh/samclemente.me/the-social-wire', 'https://knot1.tangled.sh/repo/rkbun7berbohe6huwmh2hxurqe'].includes(remote)) throw new Error('Development proof fetch requires canonical Tangled origin.');
    readGit(['fetch', '--no-tags', 'origin', pipeline.commit]);
    readGit(['cat-file', '-e', `${pipeline.commit}^{commit}`]);
  }
  for (const path of [...sourceFiles, `${context.github ? '.github' : '.tangled'}/workflows/${context.workflow}`]) {
    const development = readGit(['rev-parse', '--verify', `${pipeline.commit}:${path}`]).trim();
    const production = readGit(['rev-parse', '--verify', `${context.sha}:${path}`]).trim();
    if (!sha.test(development) || !sha.test(production) || development !== production) throw new Error('Production schema implementation differs from the successful Development task.');
  }
  return pipeline.commit;
}
export function taskConfiguration(context, databaseHash, challengeHash, expiresAt, developmentRevision = '') {
  if (!/^[a-f0-9]{64}$/.test(databaseHash) || !/^[a-f0-9]{64}$/.test(challengeHash) || !Number.isFinite(Date.parse(expiresAt)) || context.branch === 'main' && !sha.test(developmentRevision)) throw new Error('Invalid schema task binding.');
  return { $schema: 'https://openapi.vercel.sh/vercel.json', regions: ['sfo1'], env: {
    APP_ENV: context.appEnv, VERCEL_GIT_COMMIT_REF: context.branch, DATABASE_BACKEND: 'turso', RUNTIME_MODE: 'serverless', JOBS_RUNNER_MODE: 'external', DEPLOY_SCHEMA_INITIALIZATION: 'false',
    SPACE_SCHEMA_TASK: 'true', APPVIEW_ADDITIVE_SCHEMA: context.schema, SPACE_SCHEMA_TARGET: context.target, SPACE_SCHEMA_REVISION: context.sha, SPACE_SCHEMA_DATABASE_HASH: databaseHash, SPACE_SCHEMA_CHALLENGE_HASH: challengeHash, SPACE_SCHEMA_EXPIRES_AT: expiresAt, SPACE_SCHEMA_DEVELOPMENT_REVISION: developmentRevision,
  }, schedules: { maintenance: { schedule: context.branch === 'main' ? '*/15 * * * *' : '0 * * * *', path: '/internal/schedules/maintenance', requestMethod: 'GET', timezone: 'UTC', jitter: 15 } }, services: { 'space-schema-initializer': { root: 'services/appview', framework: 'go', entrypoint: 'cmd/space-schema-initialize/main.go', buildCommand: 'go build -trimpath -ldflags="-s -w" -o "$VERCEL_OUTPUT_FILE" ./cmd/space-schema-initialize', functions: { 'cmd/space-schema-initialize/main.go': { maxDuration: 300, regions: ['sfo1'] } } } }, rewrites: [{ source: '/(.*)', destination: { service: 'space-schema-initializer' } }] };
}
export function verifySchedule(raw, context, inactive = false) {
  const value = raw?.schedule ?? raw;
  if (value?.name !== 'maintenance' || value.ownerId !== team || value.projectId !== project || value.namespace !== 'default' || value.source !== 'static' || value.timezone !== 'UTC' || value.expression?.type !== 'cron' || value.expression.cron !== (context.branch === 'main' ? '*/15 * * * *' : '0 * * * *') || value.jitter !== 15 || value.target?.type !== 'path' || value.target.path !== '/internal/schedules/maintenance' || value.target.requestMethod !== 'GET' || typeof value.scheduleId !== 'string' || !value.scheduleId || !['active', 'inactive'].includes(value.state) || inactive && value.state !== 'inactive') throw new Error('Exact maintenance dispatcher could not be verified.');
  return value;
}
export async function withMaintenanceRestoration(controller, operation) {
  const snapshot = await controller.snapshot();
  try { await controller.pause(snapshot); return await operation(snapshot); }
  finally { await controller.restore(snapshot); }
}
function sourceArchive(path, config) {
  const remove = directory => { for (const item of readdirSync(directory, { withFileTypes: true })) { if (['.git', '.vercel'].includes(item.name)) continue; const child = join(directory, item.name); if (item.isSymbolicLink()) throw new Error('Task archive contains a symbolic link.'); if (item.isDirectory()) remove(child); else if (['vercel.json', 'vercel.ts'].includes(item.name)) rmSync(child); } };
  remove(path); writeFileSync(join(path, 'vercel.json'), JSON.stringify(config), { mode: 0o600, flag: 'wx' });
  mkdirSync(join(path, '.vercel'), { recursive: true }); writeFileSync(join(path, '.vercel/project.json'), JSON.stringify({ orgId: team, projectId: project }), { mode: 0o600 });
}
function deploymentURL(raw) { const value = new URL(raw); if (value.protocol !== 'https:' || value.username || value.password || value.pathname !== '/' || value.search || value.hash || !/^the-social-wire(?:-web)?-[a-z0-9]{6,64}-sam-clemente-s-team\.vercel\.app$/.test(value.hostname)) throw new Error('Invalid unique task deployment origin.'); return value.origin; }
export async function initializeSpaceSchema({ cwd = process.cwd(), environment = process.env, execute = command, request = fetch, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), now = Date.now, report = receipt => console.log(`SPACE_SCHEMA_RECOVERY_RECEIPT ${JSON.stringify(receipt)}`) } = {}) {
  const context = schemaContext(environment), end = now() + 28 * 60_000;
  const schema = context.schema;
  const recovery = { environment: context.appEnv, schema, revision: context.sha, pipeline: context.pipeline, phase: 'verification', mutationAttempted: false, mutationConfirmed: false, restorationAttempted: false, restored: false };
  const clean = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'SSH_AUTH_SOCK'].filter(key => environment[key]).map(key => [key, environment[key]]));
  const readGit = args => execute('git', args, { cwd, environment: clean, capture: true, timeout: 60_000 });
  verifyCheckout(context.sha, { cwd, readGit });
  if (!['https://github.com/CountableNewt/the-social-wire', 'https://github.com/CountableNewt/the-social-wire.git', 'git@tangled.org:samclemente.me/the-social-wire', 'https://tangled.org/samclemente.me/the-social-wire', `https://knot1.tangled.sh/${repo}`, `ssh://git@knot1.tangled.sh/${repo}`, 'https://knot1.tangled.sh/samclemente.me/the-social-wire', 'https://knot1.tangled.sh/repo/rkbun7berbohe6huwmh2hxurqe'].includes(readGit(['remote', 'get-url', 'origin']).trim())) throw new Error('Canonical Tangled remote required.');
  assertCurrentBranch(context, readGit);
  const pipeline = async id => { const url = new URL('/xrpc/org.tangled.ci.getPipeline', context.spindle); url.searchParams.set('repo', repo); url.searchParams.set('pipeline', id); const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) }); if (!response.ok) throw new Error('Cannot verify schema pipeline.'); const text = await response.text(); if (Buffer.byteLength(text) > 1024 * 1024) throw new Error('Pipeline response too large.'); const value = parse(text); if (value.id !== id) throw new Error('Pipeline substitution.'); return value; };
  await waitForVerification(context, { request, attempts: 1, intervalMS: 0 });
  if (context.github) await verifyRun(context.pipeline, context.workflow, context.branch, context.sha, { running: true, request });
  else verifyWorkflow(await pipeline(context.pipeline), context, 'running');
  let developmentRevision = '';
  if (context.branch === 'main') { readGit(['fetch', '--no-tags', 'origin', '+refs/heads/dev:refs/remotes/origin/dev' ]);
    if (context.github) {
      const commit = await verifyRun(context.developmentPipeline, context.workflow, 'dev', undefined, { request });
      developmentRevision = verifyDevelopmentFiles({ commit }, context, readGit);
    } else developmentRevision = verifyDevelopmentReceipt(await pipeline(context.developmentPipeline), context, readGit);
  }
  let candidate;
  const directory = mkdtempSync(join(tmpdir(), 'social-wire-space-schema-')), control = join(directory, 'control'), archive = join(directory, 'source');
  try {
  mkdirSync(join(control, '.vercel'), { recursive: true }); writeFileSync(join(control, '.vercel/project.json'), JSON.stringify({ orgId: team, projectId: project }), { mode: 0o600 });
  const cliEnv = { ...clean, VERCEL_TOKEN: environment.VERCEL_WEB_TOKEN, VERCEL_ORG_ID: team, VERCEL_PROJECT_ID: project };
  const run = (args, options = {}) => execute('vercel', args, { cwd: control, environment: cliEnv, capture: true, timeout: 30_000, ...options });
  const api = (path, method = 'GET', bodyFile) => { const output = run(['api', `${path}${path.includes('?') ? '&' : '?'}teamId=${team}`, '--method', method, ...(method === 'DELETE' ? ['--dangerously-skip-permissions'] : []), ...(bodyFile ? ['--input', bodyFile] : [])]); return output ? parse(output) : undefined; };
  const guardProject = () => {
    const value = api(`/v9/projects/${project}`);
    if (value?.id !== project || value.accountId !== team || value.name !== 'the-social-wire-web' || (value.rootDirectory ?? null) !== null || !['all', 'all_except_custom_domains'].includes(value.ssoProtection?.deploymentType)) throw new Error('Canonical project identity/root/protection did not verify.');
  };
  const guardDomains = () => verifyPreviewDomainStaging({ name: 'consolidated', project, domains: ['testing.thesocialwire.app', 'api.testing.thesocialwire.app'] }, context, cliEnv, execute, control);
  recovery.phase = 'project-identity'; guardProject(); recovery.phase = 'development-domain-staging'; guardDomains();
  const domains = context.branch === 'main' ? ['thesocialwire.app', 'api.thesocialwire.app'] : ['testing.thesocialwire.app', 'api.testing.thesocialwire.app'];
  const aliases = () => domains.map(domain => { const alias = api(`/v4/aliases/${domain}?projectId=${project}`); if (alias.alias !== domain || alias.projectId !== project || !/^dpl_[A-Za-z0-9]+$/.test(alias.deploymentId ?? '')) throw new Error('Invalid stable alias.'); return alias; });
  recovery.phase = 'accepted-alias-snapshot';
  const bindings = aliases(); if (bindings[0].deploymentId !== bindings[1].deploymentId) throw new Error('Stable domains do not share one accepted runtime.');
  recovery.phase = 'accepted-runtime-identity';
  const accepted = api(`/v13/deployments/${bindings[0].deploymentId}`);
  const verifyRuntime = (value, commit) => {
    if (!/^dpl_[A-Za-z0-9]+$/.test(value?.id ?? '') || value.projectId !== project ||
      (value.teamId ?? value.ownerId) !== team || value.readyState !== 'READY' ||
      (value.gitMetadata?.commitRef ?? value.meta?.gitCommitRef) !== context.branch ||
      (value.gitMetadata?.commitSha ?? value.meta?.gitCommitSha) !== commit ||
      (context.branch === 'main' ? value.target !== 'production' : value.target != null && value.target !== 'preview') ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(value.creator?.uid ?? '')) throw new Error('Accepted runtime/source verification failed.');
    return acceptedRuntimeLayout(value.services);
  };
  const acceptedCommit = accepted.gitMetadata?.commitSha ?? accepted.meta?.gitCommitSha;
  if (!sha.test(acceptedCommit ?? '')) throw new Error('Invalid accepted runtime revision.');
  const acceptedLayout = verifyRuntime(accepted, acceptedCommit);
  const guardAliases = () => { guardProject(); guardDomains(); if (aliases().some(alias => alias.deploymentId !== accepted.id)) { recovery.concurrentRelease = true; throw new Error('Stable release changed during schema task.'); } };
  const schedules = args => requestSchemaSchedule(args[0], context, accepted.creator.uid, { token: environment.VERCEL_WEB_TOKEN, request });
  const list = async () => { const page = await schedules(['list']); if (!Array.isArray(page.data) || page.cursor != null || page.pagination?.next != null || page.data.some(item => item.name !== 'maintenance') || page.data.length > 1) throw new Error('Ambiguous maintenance schedule catalog.'); return page.data; };
  const maintenance = {
    snapshot: async () => { recovery.phase = 'maintenance-snapshot'; const values = await list(); if (values.length !== 1) throw new Error('Maintenance dispatcher missing before task.'); const value = verifySchedule(values[0], context); recovery.maintenance = { scheduleID: value.scheduleId, priorState: value.state, acceptedDeploymentID: accepted.id, acceptedCommit, creatorUID: accepted.creator.uid, branch: context.branch }; return value; },
    pause: async snapshot => { recovery.phase = 'maintenance-pause'; if (snapshot.state === 'active') verifySchedule(await schedules(['disable', 'maintenance']), context, true); verifySchedule(await schedules(['inspect', 'maintenance']), context, true); },
    drain: async () => { recovery.phase = 'maintenance-drain'; guardAliases(); const until = now() + 300_000; while (now() < until) await sleep(Math.min(30_000, until - now())); guardAliases(); const values = await list(); if (values.length) verifySchedule(values[0], context, true); },
    restore: async snapshot => {
      recovery.phase = 'maintenance-restore'; recovery.restorationAttempted = true;
      guardAliases(); let values = await list(); let reRegistered = false;
      if (!values.length) {
        // A cron-free task can remove a static schedule. Re-register only the
        // exact retained source, never deploy the new application implicitly.
        // Match the pinned CLI's redeploy body and deploy --skip-domain mapping.
        // Redeploy itself has no domain-suppression flag; never move live aliases.
        const bodyFile = join(directory, 'restore-runtime.json');
        writeFileSync(bodyFile, JSON.stringify({ deploymentId: accepted.id, name: 'the-social-wire-web', meta: { action: 'redeploy' }, ...(context.target === 'production' ? { target: 'production' } : {}), autoAssignCustomDomains: false }), { mode: 0o600, flag: 'wx' });
        const created = api('/v13/deployments?forceNew=1', 'POST', bodyFile);
        if (!/^dpl_[A-Za-z0-9]+$/.test(created?.id ?? '') || created.id === accepted.id || created.id === candidate?.id) throw new Error('Invalid retained runtime deployment ID.');
        const deadline = Math.min(end, now() + 10 * 60_000);
        let restored;
        while (true) {
          guardAliases();
          restored = api(`/v13/deployments/${created.id}`);
          if (restored?.id !== created.id || restored.projectId !== project || (restored.teamId ?? restored.ownerId) !== team || restored.creator?.uid !== accepted.creator.uid || (restored.gitMetadata?.commitSha ?? restored.meta?.gitCommitSha) !== acceptedCommit) throw new Error('Restored runtime identity/source changed.');
          if (restored.readyState === 'READY') break;
          if (!['QUEUED', 'INITIALIZING', 'BUILDING'].includes(restored.readyState) || now() >= deadline) throw new Error('Retained runtime did not become ready within its bound.');
          await sleep(Math.min(15_000, deadline - now()));
        }
        if (verifyRuntime(restored, acceptedCommit) !== acceptedLayout) throw new Error('Restored runtime layout changed.');
        deploymentURL(`https://${restored.url}`);
        const restoredAliases = api(`/v2/deployments/${created.id}/aliases`);
        if (!Array.isArray(restoredAliases?.aliases) || restoredAliases.aliases.length) throw new Error('Retained recovery runtime unexpectedly acquired aliases.');
        guardAliases();
        values = await list(); reRegistered = true;
      }
      if (values.length !== 1 || !reRegistered && values[0].scheduleId !== snapshot.scheduleId) throw new Error('Maintenance static configuration could not be restored.');
      verifySchedule(values[0], context);
      if (values[0].state !== snapshot.state) verifySchedule(await schedules([snapshot.state === 'active' ? 'enable' : 'disable', 'maintenance']), context, snapshot.state === 'inactive');
      const final = verifySchedule(await schedules(['inspect', 'maintenance']), context); if (final.state !== snapshot.state) throw new Error('Maintenance state restoration failed.'); guardAliases(); recovery.restored = true;
    },
  };
    recovery.phase = 'source-archive'; prepareSourceArchive(cwd, archive, context, clean, execute);
    const challenge = randomBytes(32).toString('hex'), challengeHash = digest(challenge), expiresAt = new Date(now() + 19 * 60_000).toISOString();
    recovery.phase = 'task-configuration'; sourceArchive(archive, taskConfiguration(context, environment.TANGLED_INPUT_APPVIEW_DATABASE_ORIGIN_SHA256, challengeHash, expiresAt, developmentRevision));
    const verifyTaskDeployment = deployment => {
      if (deployment.projectId !== project || (deployment.teamId ?? deployment.ownerId) !== team || deployment.readyState !== 'READY' || deployment.creator?.uid !== accepted.creator.uid || deployment.meta?.tangledCommitSha !== context.sha || deployment.meta?.tangledPipelineId !== context.pipeline || deployment.meta?.tangledVerificationPipelineId !== context.verificationPipeline || deployment.meta?.spaceSchemaTask !== schema || (deployment.gitMetadata?.commitRef ?? deployment.meta?.gitCommitRef) !== context.branch || (deployment.gitMetadata?.commitSha ?? deployment.meta?.gitCommitSha) !== context.sha || deployment.meta?.spaceSchemaChallengeHash !== challengeHash || (context.target === 'production' ? deployment.target !== 'production' : deployment.target != null && deployment.target !== 'preview') || deployment.services?.length !== 1 || deployment.services[0].name !== 'space-schema-initializer' || deployment.services[0].root !== 'services/appview' || deployment.services[0].framework !== 'go' || deployment.services[0].entrypoint !== 'cmd/space-schema-initialize/main.go' || Object.keys(deployment.services[0].functions ?? {}).length !== 1 || deployment.services[0].functions?.['cmd/space-schema-initialize/main.go']?.maxDuration !== 300 || !['TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN'].every(key => deployment.env?.includes(key))) throw new Error('Task deployment provenance/environment verification failed.');
    };
    return await withMaintenanceRestoration(maintenance, async () => {
      try {
        guardAliases(); recovery.phase = 'task-deployment';
        const output = execute('vercel', [...deploymentArguments(context, { project }), '--meta', `spaceSchemaTask=${schema}`, '--meta', `spaceSchemaChallengeHash=${challengeHash}`], { cwd: archive, environment: cliEnv, capture: true, timeout: 5 * 60_000 });
        const url = deploymentURL(output.trim().split(/\s+/).at(-1)), deployment = api(`/v13/deployments/${new URL(url).hostname}`);
        verifyTaskDeployment(deployment);
        candidate = { id: deployment.id, url }; if (!/^dpl_[A-Za-z0-9]+$/.test(candidate.id)) throw new Error('Invalid deployment ID.');
        const guardTask = () => { guardAliases(); const page = api(`/v2/deployments/${candidate.id}/aliases`); if (!Array.isArray(page.aliases) || page.aliases.length) throw new Error('Task must remain alias-free.'); };
        guardTask();
        const anonymous = await request(new URL('/_internal/space-schema-initialize', url), { method: 'POST', redirect: 'manual', body: '{}', signal: AbortSignal.timeout(15_000), headers: { 'Content-Type': 'application/json' } });
        if (![401, 403].includes(anonymous.status)) throw new Error('Deployment protection must deny anonymous task access.');
        // Preserve the static dispatcher across deploys, but never assume its
        // inactive state survived platform reconciliation.
        const afterDeploy = await list();
        if (afterDeploy.length) {
          const observed = verifySchedule(afterDeploy[0], context);
          if (observed.state === 'active') verifySchedule(await schedules(['disable', 'maintenance']), context, true);
          verifySchedule(await schedules(['inspect', 'maintenance']), context, true);
        }
        await maintenance.drain();
        const invoke = action => { if (now() + 270_000 >= Math.min(end, Date.parse(expiresAt))) throw new Error('Insufficient task lifetime.'); const path = join(directory, `${action}.json`); writeFileSync(path, JSON.stringify({ action, revision: context.sha, challenge }), { mode: 0o600, flag: 'wx' }); const body = parse(run(['curl', '/_internal/space-schema-initialize', '--deployment', url, '--', '--request', 'POST', '--header', 'Content-Type: application/json', '--data-binary', `@${path}`, '--fail', '--silent', '--show-error', '--max-time', '270', '--max-redirs', '0', '--retry', '0'], { timeout: 285_000 })); if (body.environment !== context.appEnv || body.revision !== context.sha || body.schema !== schema || body.ready !== true || body.initialized !== (action === 'initialize')) throw new Error('Schema task receipt did not verify.'); };
        recovery.phase = 'preflight'; invoke('preflight'); guardTask(); assertCurrentBranch(context, readGit); verifyCheckout(context.sha, { cwd, readGit });
        recovery.phase = 'initialize'; recovery.mutationAttempted = true; invoke('initialize'); recovery.mutationConfirmed = true; guardTask();
        return { environment: context.appEnv, revision: context.sha, schema, initialized: true, developmentRevision };
      } catch (error) { recovery.failedPhase ??= recovery.phase; recovery.failure ??= safeTaskFailure(error); throw error; } finally {
        recovery.phase = 'task-cleanup';
        try {
          if (candidate) {
            guardAliases();
            const page = api(`/v2/deployments/${candidate.id}/aliases`);
            if (!Array.isArray(page.aliases) || page.aliases.length) throw new Error('Aliased task cleanup refused.');
            const actual = api(`/v13/deployments/${candidate.id}`);
            verifyTaskDeployment(actual);
            if (actual.id !== candidate.id || deploymentURL(`https://${actual.url}`) !== candidate.url) throw new Error('Task cleanup identity changed.');
            const receipt = api(`/v13/deployments/${candidate.id}`, 'DELETE');
            if (receipt?.uid !== candidate.id || receipt.state !== 'DELETED') throw new Error('Task deletion receipt did not verify.');
          }
        } catch (error) { recovery.failedPhase ??= recovery.phase; recovery.failure ??= safeTaskFailure(error); throw error; }
      }
    });
  } catch (error) { recovery.failedPhase ??= recovery.phase; recovery.failure ??= safeTaskFailure(error); throw new Error(`Space schema task stopped during ${recovery.failedPhase}; inspect its structured recovery receipt.`); } finally {
    try { report({ ...recovery, taskDeploymentID: candidate?.id, mutationResultUncertain: recovery.mutationAttempted && !recovery.mutationConfirmed, restorationRequired: Boolean(recovery.maintenance) && !recovery.restored }); }
    finally { rmSync(directory, { recursive: true, force: true }); }
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) initializeSpaceSchema().then(receipt => console.log(`SPACE_SCHEMA_RECEIPT ${JSON.stringify(receipt)}`)).catch(() => { console.error('Space schema task stopped. Inspect schema receipt and maintenance restoration; no automatic SQL mutation retry occurred.'); process.exitCode = 1; });
