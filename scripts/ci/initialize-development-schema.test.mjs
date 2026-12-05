import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { initializeDevelopmentSchema, schemaTaskContext, schemaTaskConfiguration, uniqueDeploymentURL, verifyProject,
  verifyTaskDeployment, verifyTaskResponse, classifyScheduleFailure, scheduleCommand, verifyOldDevelopmentRuntime, verifyMaintenanceSchedule, developmentMaintenance, verifyInitializationWorkflow, writeTaskArchive, team, projectID, repository, workflow, schema } from './initialize-development-schema.mjs';
const sha = 'a'.repeat(40), tree = 'b'.repeat(40), challenge = 'c'.repeat(64);
const challengeHash = createHash('sha256').update(challenge).digest('hex');
const url = 'https://the-social-wire-web-abc123456-sam-clemente-s-team.vercel.app';
const environment = { CI: 'true', PATH: '/usr/bin', HOME: '/tmp/ci-home', TMPDIR: '/tmp', TANGLED_SCHEMA_TASK_WORKFLOW: workflow,
  TANGLED_REF: 'refs/heads/dev', TANGLED_REF_NAME: 'dev', TANGLED_SHA: sha, TANGLED_PIPELINE_KIND: 'manual',
  TANGLED_PIPELINE_ID: 'initialize', TANGLED_REPO_REPO_DID: repository, TANGLED_INPUT_VERIFICATION_PIPELINE_ID: 'verified',
  TANGLED_SPINDLE_URL: 'https://spindle.tangled.network', TANGLED_VERCEL_TOPOLOGY: 'consolidated',
  VERCEL_ORG_ID: team, VERCEL_WEB_PROJECT_ID: projectID, VERCEL_WEB_TOKEN: 'existing-token', TURSO_AUTH_TOKEN: 'must-never-reach-ci-children' };
const context = schemaTaskContext(environment);
const project = { id: projectID, accountId: team, name: 'the-social-wire-web', rootDirectory: null, ssoProtection: { deploymentType: 'all_except_custom_domains' } };
const config = schemaTaskConfiguration(context, challengeHash, '2030-01-01T00:19:00Z');
function deployment() { return { id: 'dpl_task', url: new URL(url).hostname, projectId: projectID, ownerId: team, readyState: 'READY', target: 'preview', alias: [], creator: { uid: 'creatorUID' }, services: [{ name: 'schema-initializer', ...config.services['schema-initializer'] }],
  gitMetadata: { commitRef: 'dev', commitSha: sha }, meta: { tangledCommitSha: sha, tangledPipelineId: 'initialize', tangledVerificationPipelineId: 'verified', githubDeployment: '1', githubCommitRef: 'dev', schemaTask: 'development-schema-initialization', schemaTaskChallengeHash: challengeHash },
  env: [...Object.keys(config.env), 'TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN', 'SCHEDULING_TURSO_DATABASE_URL', 'SCHEDULING_TURSO_AUTH_TOKEN', 'SOCIAL_DRAFT_STORAGE_KEY', 'SCHEDULING_STORAGE_KEY', 'BLOB_READ_WRITE_TOKEN', 'JOBS_SECRET', 'CRON_SECRET', 'PDS_ATTESTATION_RECEIPT_SECRET'] }; }
function taskPipeline() { return { id: 'initialize', repo: repository, commit: sha, trigger: { $type: 'org.tangled.ci.trigger.manual', repo: repository, ref: 'refs/heads/dev', commit: sha }, workflows: [{ id: workflow, status: 'running', definition: { id: workflow, source: { $type: 'org.tangled.ci.defs#fileSource', repo: repository, commit: sha, path: `.tangled/workflows/${workflow}` } } }] }; }

test('only explicit canonical protected Development CI can initialize', () => {
  for (const patch of [{ CI: undefined }, { TANGLED_SCHEMA_TASK_WORKFLOW: 'deploy.yml' }, { TANGLED_PIPELINE_KIND: 'push' },
    { TANGLED_REF: 'refs/heads/main', TANGLED_REF_NAME: 'main' }, { TANGLED_PIPELINE_SOURCE: 'did:plc:fork' },
    { TANGLED_VERCEL_TOPOLOGY: 'split' }, { VERCEL_ORG_ID: 'team_other' }, { VERCEL_WEB_PROJECT_ID: 'prj_other' },
    { VERCEL_WEB_TOKEN: '' }, { TANGLED_REPO_REPO_DID: 'did:plc:fork' }]) assert.throws(() => schemaTaskContext({ ...environment, ...patch }));
});
test('single service configuration cannot start app services or Cron and only carries challenge hash', () => {
  assert.deepEqual(Object.keys(config.services), ['schema-initializer']);
  assert.equal(config.services['schema-initializer'].entrypoint, 'cmd/schema-initialize/main.go');
  assert.deepEqual(config.rewrites, [{ source: '/(.*)', destination: { service: 'schema-initializer' } }]);
  assert.equal(config.env.SCHEMA_TASK_CHALLENGE_HASH, challengeHash); assert.equal(config.env.APP_ENV, 'dev');
  assert.equal(config.env.DEPLOY_SCHEMA_INITIALIZATION, 'false');
  for (const key of ['cron', 'crons', 'schedules', 'routes', 'alias']) assert.equal(config[key], undefined);
  assert(!JSON.stringify(config).includes(challenge)); assert(!JSON.stringify(config).includes('must-never'));
  assert.throws(() => schemaTaskConfiguration({ ...context, target: 'production' }, challengeHash, '2030-01-01T00:19:00Z'));
});
test('project root and protection fail closed; custom-domain exemption protects only unique URLs', () => {
  assert.equal(uniqueDeploymentURL('https://the-social-wire-abc123456-sam-clemente-s-team.vercel.app'), 'https://the-social-wire-abc123456-sam-clemente-s-team.vercel.app');
  verifyProject(project); verifyProject({ ...project, ssoProtection: { deploymentType: 'all' } });
  for (const patch of [{ accountId: 'team_other' }, { id: 'prj_other' }, { name: 'other' }, { rootDirectory: 'apps/web' }, { ssoProtection: null }, { ssoProtection: { deploymentType: 'preview' } }]) assert.throws(() => verifyProject({ ...project, ...patch }));
  for (const value of ['https://testing.thesocialwire.app', 'https://api.testing.thesocialwire.app', 'https://the-social-wire-web-git-dev-sam-clemente-s-team.vercel.app', `${url}/path`, `${url}?secret=x`, 'https://other-abc123456-sam-clemente-s-team.vercel.app']) assert.throws(() => uniqueDeploymentURL(value));
});
test('deployment exact identity, attached names, provenance, and empty aliases required', () => {
  assert.equal(verifyTaskDeployment(deployment(), url, context, challengeHash), 'dpl_task');
  for (const patch of [{ id: 'wrong' }, { ownerId: 'team_other' }, { projectId: 'prj_other' }, { url: 'testing.thesocialwire.app' }, { target: 'production' }, { readyState: 'BUILDING' }, { alias: ['testing.thesocialwire.app'] }, { env: [] }, { meta: { ...deployment().meta, githubCommitRef: 'main' } }, { meta: { ...deployment().meta, schemaTaskChallengeHash: 'd'.repeat(64) } }, { gitMetadata: { commitSha: 'e'.repeat(40), commitRef: 'dev' } }]) assert.throws(() => verifyTaskDeployment({ ...deployment(), ...patch }, url, context, challengeHash));
});
test('initialization responses and running workflow provenance cannot be confused with another environment', async () => {
  verifyTaskResponse({ ready: true, environment: 'dev', revision: sha, schema }, 'preflight', context);
  verifyTaskResponse({ initialized: true, environment: 'dev', revision: sha, schema }, 'initialize', context);
  for (const patch of [{ initialized: false }, { environment: 'prod' }, { revision: 'b'.repeat(40) }, { schema: 'scheduling-turso-v1' }]) assert.throws(() => verifyTaskResponse({ initialized: true, environment: 'dev', revision: sha, schema, ...patch }, 'initialize', context));
  await verifyInitializationWorkflow(context, async () => Response.json(taskPipeline()));
  for (const modify of [value => { value.trigger.ref = 'refs/heads/main'; }, value => { value.workflows[0].definition.source.commit = 'b'.repeat(40); }, value => { value.workflows[0].status = 'success'; }]) {
    const pipeline = taskPipeline(); modify(pipeline); await assert.rejects(verifyInitializationWorkflow(context, async () => Response.json(pipeline)));
  }
});
test('archive removes other Vercel configurations and creates only a private initializer config', () => {
  const directory = mkdtempSync(join(tmpdir(), 'schema-archive-test-'));
  try {
    mkdirSync(join(directory, 'services/appview/cmd/schema-initialize'), { recursive: true });
    writeFileSync(join(directory, 'services/appview/cmd/schema-initialize/main.go'), 'package main');
    writeFileSync(join(directory, 'vercel.ts'), 'normal services'); writeFileSync(join(directory, 'services/vercel.json'), '{}');
    writeTaskArchive(directory, config);
    assert.equal(statSync(join(directory, 'vercel.json')).mode & 0o777, 0o600);
    assert.deepEqual(JSON.parse(readFileSync(join(directory, 'vercel.json'))), config);
    assert(!readdirSync(directory).includes('vercel.ts')); assert(!readdirSync(join(directory, 'services')).includes('vercel.json'));
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
function harness(patch = {}) {
  const calls = [], reports = [], directory = mkdtempSync(join(tmpdir(), 'schema-run-test-'));
  let initialized = 0, deleted = 0, deployed = false;
  const execute = (name, args, options) => {
    calls.push({ name, args, options });
    if (name === 'git') {
      assert.equal(options.environment.VERCEL_TOKEN, undefined); assert.equal(options.environment.VERCEL_WEB_TOKEN, undefined);
      if (args[0] === 'remote') return 'git@tangled.org:samclemente.me/the-social-wire';
      if (args[0] === 'ls-remote') return `${patch.moved && deployed ? 'f'.repeat(40) : sha}\trefs/heads/dev`;
    }
    assert.equal(options.environment.VERCEL_TOKEN, 'existing-token'); assert.equal(options.environment.TURSO_AUTH_TOKEN, undefined);
    if (args[0] === 'api') {
      if (args[1].startsWith('/v2/deployments/')) return JSON.stringify({ aliases: patch.actualAlias || patch.actualAliasAfterInitialize && initialized ? [{ alias: 'alias.thesocialwire.app', protectionBypass: { mustNotPrint: 'private' } }] : [] });
      if (args[1].startsWith('/v4/aliases/')) return JSON.stringify({ alias: args[1].split('/v4/aliases/')[1].split('?')[0], projectId: projectID, deploymentId: patch.aliasToTask && initialized ? 'dpl_task' : patch.aliasMove && deployed ? 'dpl_other' : 'dpl_old' });
      if (args[1].startsWith(`/v9/projects/${projectID}/domains/`)) { const name = decodeURIComponent(args[1].split('/domains/')[1].split('?')[0]); return JSON.stringify({ name, projectId: projectID, verified: true, gitBranch: 'chore/remove-editorial-feeds' }); }
      if (args[1].startsWith('/v9/projects/')) return JSON.stringify(patch.project ?? project);
      if (args.includes('DELETE')) { deleted++; return '{}'; }
      if (args[1].startsWith('/v13/deployments/')) return JSON.stringify({ ...deployment(), ...(patch.deployment ?? {}), ...(patch.cleanupAlias && initialized ? { alias: ['testing.thesocialwire.app'] } : {}) });
    }
    if (args[0] === 'deploy') {
      assert(args.includes('--skip-domain')); assert(args.includes('preview')); assert(!args.includes('--prod')); assert(!args.includes('--prebuilt'));
      assert.equal(JSON.parse(readFileSync(join(options.cwd, 'vercel.json'))).services['schema-initializer'].framework, 'go');
      deployed = true; return patch.url ?? url;
    }
    if (args[0] === 'curl') {
      assert.equal(args[args.indexOf('--deployment') + 1], url); assert(!args.includes('--retry-all-errors'));
      assert.equal(args[args.indexOf('--retry') + 1], '0'); assert(!args.join(' ').includes(challenge));
      const path = args[args.indexOf('--data-binary') + 1].slice(1);
      assert.equal(statSync(path).mode & 0o777, 0o600); assert.equal(statSync(directory).mode & 0o777, 0o700);
      const body = JSON.parse(readFileSync(path)); assert.equal(body.challenge, challenge); assert.equal(body.revision, sha);
      if (body.action === 'initialize') { initialized++; if (patch.uncertain) throw new Error('uncertain request result'); }
      return JSON.stringify({ [body.action === 'preflight' ? 'ready' : 'initialized']: true, environment: 'dev', revision: sha, schema });
    }
    throw new Error('Unexpected command');
  };
  const run = () => initializeDevelopmentSchema({ environment, execute, report: value => reports.push(value), checkout: () => ({ commit: sha, tree }), now: () => Date.parse('2030-01-01T00:00:00Z'), nonce: () => challenge,
    wait: async (_context, options) => assert.deepEqual(options, { attempts: 1, intervalMS: 0 }),
    request: async input => String(input).includes('spindle') ? Response.json(taskPipeline()) : new Response('', { status: patch.anonymousStatus ?? 401 }),
    maintenance: patch.maintenance ?? { snapshot: async () => ({ deploymentID: 'dpl_old', creatorUID: 'creatorUID', state: 'inactive', previousState: 'inactive' }), drain: async () => true },
    prepare: (_cwd, archive) => { mkdirSync(join(archive, 'services/appview/cmd/schema-initialize'), { recursive: true }); writeFileSync(join(archive, 'services/appview/cmd/schema-initialize/main.go'), 'package main'); },
    createDirectory: () => directory,
  });
  return { run, calls, reports, counts: () => ({ initialized, deleted }), clean: () => rmSync(directory, { recursive: true, force: true }) };
}
test('manual initialization uses protected exact preview and private body files once, then deletes only its task', async () => {
  const h = harness(); try { const result = await h.run(); assert.equal(result.initialized, true); assert.equal(result.maintenancePaused, true); assert.equal(result.restorationRequired, true); assert.equal(result.restoreMaintenanceState, 'inactive'); assert.deepEqual(h.counts(), { initialized: 1, deleted: 1 }); assert(!JSON.stringify(result).includes(challenge)); assert(!h.calls.some(call => call.args.includes('pull') || call.args.includes('alias') || call.args.includes('promote'))); } finally { h.clean(); }
});
test('moved source, public task, wrong host, and failed drain never initialize', async () => {
  for (const patch of [{ moved: true }, { aliasMove: true }, { anonymousStatus: 200 }, { url: 'https://testing.thesocialwire.app' }, { maintenance: { snapshot: async () => ({}), drain: async () => false } }]) {
    const h = harness(patch); try { await assert.rejects(h.run()); assert.equal(h.counts().initialized, 0); } finally { h.clean(); }
  }
});
test('uncertain mutation is never retried and acquired task deployment is cleaned safely', async () => {
  const h = harness({ uncertain: true }); try { await assert.rejects(h.run()); assert.deepEqual(h.counts(), { initialized: 1, deleted: 1 }); assert(h.reports.some(value => value.phase === 'initialize' && value.mutationResultUncertain === true && value.deployment.id === 'dpl_task')); assert(!JSON.stringify(h.reports).includes(challenge)); } finally { h.clean(); }
});
test('cleanup refuses a deployment that acquired any alias', async () => {
  for (const patch of [{ cleanupAlias: true }, { aliasToTask: true }, { actualAliasAfterInitialize: true }]) {
    const h = harness(patch); try { await assert.rejects(h.run()); assert.deepEqual(h.counts(), { initialized: 1, deleted: 0 }); assert.equal(h.reports.at(-1).phase, 'cleanup'); } finally { h.clean(); }
  }
});
function oldRuntime() {
  const names = ['reader', 'publishing', 'scheduling', 'analytics', 'integrations', 'maintenance'];
  return { id: 'dpl_old', projectId: projectID, ownerId: team, readyState: 'READY', target: null, meta: { gitCommitRef: 'dev', gitCommitSha: 'd'.repeat(40) }, creator: { uid: 'creatorUID' },
    services: [{ name: 'web', root: 'apps/web' }, ...names.map(name => ({ name, root: 'services/appview', framework: 'go', entrypoint: `cmd/${name}/main.go`, functions: { [`cmd/${name}/main.go`]: { maxDuration: 300 } } }))] };
}
function dispatcher() { return { scheduleId: 'schedule_known', ownerId: team, projectId: projectID, name: 'maintenance', namespace: 'default', timezone: 'UTC', expression: { type: 'cron', cron: '0 * * * *' }, jitter: 15,
  target: { type: 'path', path: '/internal/schedules/maintenance', requestMethod: 'GET' }, source: 'static', state: 'active' }; }
test('old accepted runtime and exact dispatcher policy fail closed', () => {
  assert.deepEqual(verifyOldDevelopmentRuntime(oldRuntime()), { deploymentID: 'dpl_old', creatorUID: 'creatorUID' });
  const old = oldRuntime(); old.services[1].functions['cmd/reader/main.go'].maxDuration = 301;
  assert.throws(() => verifyOldDevelopmentRuntime(old));
  for (const patch of [{ meta: { gitCommitRef: 'main', gitCommitSha: sha } }, { projectId: 'prj_other' }, { creator: {} }, { services: [] }]) assert.throws(() => verifyOldDevelopmentRuntime({ ...oldRuntime(), ...patch }));
  verifyMaintenanceSchedule({ status: 'ok', schedule: dispatcher() });
  for (const patch of [{ projectId: 'prj_other' }, { namespace: 'production' }, { name: 'other' }, { source: 'dynamic' }, { jitter: 16 }, { expression: { type: 'cron', cron: '*/15 * * * *' } }, { target: { type: 'path', path: '/other', requestMethod: 'GET' } }]) assert.throws(() => verifyMaintenanceSchedule({ ...dispatcher(), ...patch }));
  assert.throws(() => verifyMaintenanceSchedule(dispatcher(), { inactive: true }));
});
test('maintenance disables only old creator dev track, proves removal, and waits the full bounded 300 seconds', async () => {
  let clock = 0, disabled = false, removed = false;
  const waits = [], commands = [];
  const api = path => {
    if (path.startsWith('/v4/aliases/')) return { alias: path.split('/v4/aliases/')[1].split('?')[0], projectId: projectID, deploymentId: 'dpl_old' };
    return oldRuntime();
  };
  const execute = (name, args) => {
    assert.equal(name, 'vercel'); commands.push(args);
    assert.equal(args[args.indexOf('--user') + 1], 'creatorUID'); assert.equal(args[args.indexOf('--git-branch') + 1], 'dev');
    assert.equal(args[args.indexOf('--namespace') + 1], 'default'); assert(!args.includes('--environment'));
    assert(args.includes('--non-interactive')); assert.equal(args[args.indexOf('--scope') + 1], team);
    if (args[1] === 'disable') disabled = true;
    if (args[1] === 'list') return JSON.stringify({ data: removed ? [] : [dispatcher()], cursor: null });
    return JSON.stringify({ status: 'ok', schedule: { ...dispatcher(), state: disabled ? 'inactive' : 'active' } });
  };
  const controller = developmentMaintenance({ api, execute, now: () => clock, sleep: async ms => { waits.push(ms); clock += ms; }, deadline: 900_000 });
  const snapshot = await controller.snapshot(); assert.equal(snapshot.creatorUID, 'creatorUID'); assert.equal(disabled, true);
  await assert.rejects(controller.drain({ dispatcher: snapshot, deployment: deployment() }), /not removed/);
  removed = true;
  assert.equal(await controller.drain({ dispatcher: snapshot, deployment: deployment() }), true);
  assert.equal(clock, 300_000); assert.equal(waits.length, 10); assert(waits.every(ms => ms <= 30_000));
  assert.equal(commands.filter(args => args[1] === 'disable').length, 1);
});
test('workflow remains explicit Development-only with existing pinned CLI and no runtime secret pull', () => {
  const source = readFileSync('.tangled/workflows/initialize-development-schema.yml', 'utf8');
  assert.match(source, /event: manual\n\s+branch: \[dev\]/);
  assert.match(source, /vercel@65\.16\.0/); assert.match(source, /env -i PATH=/);
  assert.match(source, /TANGLED_SCHEMA_TASK_WORKFLOW: initialize-development-schema\.yml/);
  assert(!/vercel (pull|env|alias|promote)|--prod|TURSO_AUTH_TOKEN|CRON_SECRET/.test(source));
});
test('actual alias API prevents initialization even when deployment alias metadata is empty', async () => {
  const h = harness({ actualAlias: true });
  try {
    await assert.rejects(h.run()); assert.deepEqual(h.counts(), { initialized: 0, deleted: 0 });
    assert(!JSON.stringify(h.reports).includes('protectionBypass')); assert(!JSON.stringify(h.reports).includes('mustNotPrint'));
  } finally { h.clean(); }
});
test('an initially inactive dispatcher is recorded and never enabled or unnecessarily disabled', async () => {
  const commands = [];
  const controller = developmentMaintenance({ api: path => path.startsWith('/v4/aliases/')
    ? { alias: path.split('/v4/aliases/')[1].split('?')[0], projectId: projectID, deploymentId: 'dpl_old' } : oldRuntime(),
    execute: (_name, args) => { commands.push(args); const schedule = { ...dispatcher(), state: 'inactive' }; return JSON.stringify(args[1] === 'list' ? { data: [schedule], cursor: null } : { schedule }); },
    now: () => 0, sleep: async () => {}, deadline: 900_000 });
  const result = await controller.snapshot();
  assert.equal(result.previousState, 'inactive'); assert.equal(result.state, 'inactive');
  assert(!commands.some(args => ['enable', 'disable'].includes(args[1])));
});
test('maintenance diagnostics identify failing command without retaining raw errors', async () => {
  const controller = developmentMaintenance({ api: path => path.startsWith('/v4/aliases/')
    ? { alias: path.split('/v4/aliases/')[1].split('?')[0], projectId: projectID, deploymentId: 'dpl_old' } : oldRuntime(),
    execute: () => { throw new Error('vercel schedules failed (exit 1, code unavailable); deployment stopped.'); },
    now: () => 0, sleep: async () => {}, deadline: 900_000 });
  await assert.rejects(controller.snapshot(), error => {
    assert.equal(error.step, 'maintenance-inspect-command');
    assert.deepEqual(error.commandFailure, { exitStatus: '1', code: 'unavailable' });
    return true;
  });
  const timedOut = developmentMaintenance({ api: () => { throw new Error('vercel api failed (exit unknown, code ETIMEDOUT); deployment stopped.'); }, execute: () => '', now: () => 0, sleep: async () => {}, deadline: 900_000 });
  await assert.rejects(timedOut.snapshot(), error => {
    assert.equal(error.step, 'maintenance-alias-snapshot');
    assert.deepEqual(error.commandFailure, { exitStatus: 'unknown', code: 'ETIMEDOUT' });
    return true;
  });
  const secret = 'private-response-must-not-be-logged';
  const opaque = developmentMaintenance({ api: () => { throw new Error(secret); }, execute: () => '', now: () => 0, sleep: async () => {}, deadline: 900_000 });
  await assert.rejects(opaque.snapshot(), error => {
    assert.equal(error.step, 'maintenance-alias-snapshot');
    assert(!JSON.stringify(error).includes(secret)); assert(!error.message.includes(secret));
    return true;
  });
});
test('schedule failures expose only finite machine reasons, error codes, and HTTP statuses', () => {
  const reasons = ['missing_scope', 'login_required', 'plan_upgrade_required', 'schedules_not_enabled', 'permission_denied', 'project_not_found', 'not_found', 'rate_limited', 'api_error', 'invalid_arguments'];
  for (const reason of reasons) {
    assert.equal(classifyScheduleFailure({ status: 1, stdout: JSON.stringify({ status: 'error', reason, message: 'never print this private response', data: { httpStatus: 403 } }) }).reason, reason);
  }
  assert.deepEqual(classifyScheduleFailure({ status: 2, stdout: JSON.stringify({ reason: 'PERMISSION_DENIED', error: { code: 'missing_team_param', message: 'secret' }, data: { httpStatus: 401 } }) }), {
    category: 'structured-cli-error', exitStatus: '2', code: 'unavailable', reason: 'permission_denied', errorCode: 'missing_team_param', httpStatus: 401,
  });
  const secret = 'unknown-private-value';
  const unknown = classifyScheduleFailure({ status: 9999, code: secret, stdout: JSON.stringify({ reason: secret, error: { code: secret }, message: secret, data: { httpStatus: secret } }), stderr: secret });
  assert.deepEqual(unknown, { category: 'unclassified-cli-failure', exitStatus: 'unknown', code: 'unavailable' });
  assert(!JSON.stringify(unknown).includes(secret));
});
test('bounded schedule runner classifies timeouts and known routine errors without retaining captured output', () => {
  const secret = 'runtime-token-value';
  const metadata = classifyScheduleFailure({ status: null, code: 'ETIMEDOUT', stdout: secret, stderr: secret });
  assert.deepEqual(metadata, { category: 'command-timeout', exitStatus: 'unknown', code: 'ETIMEDOUT' });
  for (const [message, category] of [
    ['Error: No existing credentials found. Please login.', 'authentication-failure'],
    ["Your codebase isn't linked to a project on Vercel.", 'missing-project-context'],
    ['Error: unknown or unexpected option: --some-option', 'unsupported-cli-option'],
    ['Failed to connect to the Schedules API. Check your connection and try again.', 'schedules-api-connection-failure'],
  ]) assert.equal(classifyScheduleFailure({ status: 1, stderr: message }).category, category);
  assert.throws(() => scheduleCommand('vercel', ['schedules', 'inspect', 'maintenance'], { cwd: '/private/task', environment: { VERCEL_TOKEN: secret } }, (_command, _args, options) => {
    assert.equal(options.timeout, 30_000); assert.deepEqual(options.stdio, ['ignore', 'pipe', 'pipe']); assert.equal(options.env.VERCEL_TOKEN, secret);
    throw { status: 1, stdout: JSON.stringify({ reason: 'login_required', message: secret, error: { code: secret } }), stderr: secret };
  }), error => {
    assert.equal(error.safeFailure.reason, 'login_required'); assert(!JSON.stringify(error).includes(secret)); assert(!error.message.includes(secret));
    assert.equal(error.stdout, undefined); assert.equal(error.stderr, undefined); assert.equal(error.cause, undefined); return true;
  });
});
test('JSON-mode schedule errors are classified from stderr without retaining private messages', () => {
  const secret = 'private-runtime-value';
  for (const reason of ['login_required', 'permission_denied', 'not_linked', 'scope_not_accessible', 'project_settings_required', 'network_error']) {
    const result = classifyScheduleFailure({ status: 1, stdout: '', stderr: Buffer.from(JSON.stringify({ status: 'error', reason, message: secret, next: [{ command: secret }] })) });
    assert.equal(result.reason, reason);
    assert.equal(result.category, 'structured-cli-error');
    assert(!JSON.stringify(result).includes(secret));
  }
  const result = classifyScheduleFailure({ status: 1, stdout: JSON.stringify({ status: 'ok' }), stderr: JSON.stringify({ reason: 'not_linked', message: secret }) });
  assert.equal(result.reason, 'not_linked');
  const unknown = classifyScheduleFailure({ status: 1, stderr: JSON.stringify({ reason: secret, message: secret }) });
  assert.equal(unknown.reason, undefined);
  assert(!JSON.stringify(unknown).includes(secret));
});
test('schedule machine diagnostics survive guard wrapping without surfacing messages', async () => {
  const controller = developmentMaintenance({ api: path => path.startsWith('/v4/aliases/')
    ? { alias: path.split('/v4/aliases/')[1].split('?')[0], projectId: projectID, deploymentId: 'dpl_old' } : oldRuntime(),
    execute: () => assert.fail('Unexpected generic command runner'),
    scheduleExecute: (name, args, options) => scheduleCommand(name, args, options, () => { throw { status: 1, stdout: Buffer.from(JSON.stringify({ reason: 'permission_denied', data: { httpStatus: 403 }, message: 'private-details' })) }; }),
    now: () => 0, sleep: async () => {}, deadline: 900_000 });
  await assert.rejects(controller.snapshot(), error => {
    assert.equal(error.step, 'maintenance-inspect-command'); assert.equal(error.commandFailure.reason, 'permission_denied');
    assert.equal(error.commandFailure.httpStatus, 403); assert(!JSON.stringify(error).includes('private-details')); return true;
  });
});
test('unclassified schedule command errors include bounded operational detail with credentials redacted', () => {
  const token = 'private/token+value';
  const environment = { VERCEL_TOKEN: token, ANOTHER_SECRET: 'another-private-value' };
  const result = classifyScheduleFailure({ status: 1, stderr: `Retrieving project…\nError: provider rejected ${token} ${encodeURIComponent(token)} another-private-value Bearer opaque-value https://example.test/path?token=opaque-value` }, environment);
  assert.match(result.detail, /^Error: provider rejected/);
  for (const value of [token, encodeURIComponent(token), 'another-private-value', 'opaque-value']) assert(!JSON.stringify(result).includes(value));
  assert(result.detail.length <= 400);
  const structured = classifyScheduleFailure({ status: 1, stderr: JSON.stringify({ message: `Error: ${token} ${'x'.repeat(600)}` }) }, environment);
  assert(!structured.detail.includes(token)); assert(structured.detail.length <= 400);
  const spawn = classifyScheduleFailure({ status: 1, message: 'Error: execution unavailable' }, environment);
  assert.equal(spawn.detail, 'Error: execution unavailable');
  const empty = classifyScheduleFailure({ status: 1, stderr: Buffer.alloc(0), stdout: Buffer.alloc(0), message: 'Error [ERR_EXECUTION]: process failed\n    at internal\nNode.js v24' }, environment);
  assert.equal(empty.detail, 'Error [ERR_EXECUTION]: process failed');
  for (const separator of ['\u001b[31m', '\u0008']) {
    const decorated = classifyScheduleFailure({ status: 1, stderr: `Error: rejected private/${separator}token+value\u001b[0m` }, environment);
    assert(!decorated.detail.includes(token));
    assert.match(decorated.detail, /\[redacted\]/);
  }
  assert.equal(classifyScheduleFailure({ status: 1, stderr: token }).detail, undefined);
});
