import assert from 'node:assert/strict';
import { test } from 'node:test';
import { schemaContext, taskConfiguration, verifyDevelopmentReceipt, verifyWorkflow, verifySchedule, withMaintenanceRestoration, workflow, marketWorkflow, sourceFiles, repo, team, project } from './initialize-space-schema.mjs';
const revision = 'a'.repeat(40), dev = 'b'.repeat(40);
const environment = branch => ({ CI: 'true', TANGLED_REF_NAME: branch, TANGLED_REF: `refs/heads/${branch}`, TANGLED_SHA: revision, TANGLED_REPO_REPO_DID: repo, TANGLED_PIPELINE_ID: 'task', TANGLED_PIPELINE_KIND: 'manual', TANGLED_INPUT_VERIFICATION_PIPELINE_ID: 'verify', TANGLED_SPINDLE_URL: 'https://spindle.tangled.network', TANGLED_VERCEL_TOPOLOGY: 'consolidated', TANGLED_SCHEMA_TASK_WORKFLOW: workflow, VERCEL_ORG_ID: team, VERCEL_WEB_PROJECT_ID: project, VERCEL_WEB_TOKEN: 'opaque', TANGLED_INPUT_APPVIEW_DATABASE_ORIGIN_SHA256: 'c'.repeat(64), ...(branch === 'main' ? { TANGLED_INPUT_DEVELOPMENT_SCHEMA_PIPELINE_ID: 'dev-task' } : {}) });
const pipeline = (id, branch, commit, status, workflowID = workflow) => ({ id, repo, commit, trigger: { $type: 'org.tangled.ci.trigger.manual', repo, ref: `refs/heads/${branch}`, commit }, workflows: [{ id: workflowID, status, definition: { id: workflowID, source: { $type: 'org.tangled.ci.defs#fileSource', repo, commit, path: `.tangled/workflows/${workflowID}` } } }] });
test('only canonical protected manual targets and explicit retained DB hash pass', () => { for (const branch of ['dev', 'main']) assert.equal(schemaContext(environment(branch)).branch, branch); for (const key of ['CI', 'TANGLED_SCHEMA_TASK_WORKFLOW', 'VERCEL_ORG_ID', 'VERCEL_WEB_PROJECT_ID', 'TANGLED_INPUT_APPVIEW_DATABASE_ORIGIN_SHA256']) assert.throws(() => schemaContext({ ...environment('main'), [key]: 'wrong' })); assert.throws(() => schemaContext({ ...environment('main'), TANGLED_INPUT_DEVELOPMENT_SCHEMA_PIPELINE_ID: '' })); });
test('Production requires successful Development provenance plus identical initializer files', () => { const context = schemaContext(environment('main')), receipt = pipeline('dev-task', 'dev', dev, 'success'); assert.equal(verifyDevelopmentReceipt(receipt, context, () => 'e'.repeat(40)), dev); assert.throws(() => verifyDevelopmentReceipt({ ...receipt, id: 'substitution' }, context, () => 'e'.repeat(40))); assert.throws(() => verifyDevelopmentReceipt(pipeline('dev-task', 'dev', dev, 'failed'), context, () => 'e'.repeat(40))); assert.throws(() => verifyDevelopmentReceipt(receipt, context, args => args.at(-1).startsWith(dev) ? 'c'.repeat(40) : 'd'.repeat(40))); assert.ok(sourceFiles.includes('services/appview') && sourceFiles.includes('scripts/ci')); });
test('task construction targets exactly one bounded initializer and attaches no raw DB secrets', () => { const context = schemaContext(environment('main')); assert.throws(() => taskConfiguration(context, 'c'.repeat(64), 'd'.repeat(64), new Date().toISOString())); const config = taskConfiguration(context, 'c'.repeat(64), 'd'.repeat(64), new Date().toISOString(), dev); assert.deepEqual(Object.keys(config.services), ['space-schema-initializer']); assert.equal(config.env.APP_ENV, 'prod'); assert.equal(config.env.SPACE_SCHEMA_DEVELOPMENT_REVISION, dev); assert.equal(config.env.TURSO_AUTH_TOKEN, undefined); assert.equal(config.env.SCHEDULING_TURSO_AUTH_TOKEN, undefined); assert.equal(config.env.DEPLOY_SCHEMA_INITIALIZATION, 'false'); assert.equal(config.services['space-schema-initializer'].functions['cmd/space-schema-initialize/main.go'].maxDuration, 300); });
test('manual workflow provenance cannot substitute a push or a different source', () => { const context = schemaContext(environment('dev')), value = pipeline('task', 'dev', revision, 'running'); verifyWorkflow(value, context, 'running'); assert.throws(() => verifyWorkflow({ ...value, trigger: { ...value.trigger, $type: 'org.tangled.event.push' } }, context, 'running')); });
test('schedule guard preserves environment-specific cadence and identity', () => { for (const branch of ['dev', 'main']) { const context = schemaContext(environment(branch)); const value = { name: 'maintenance', ownerId: team, projectId: project, namespace: 'default', source: 'static', timezone: 'UTC', expression: { type: 'cron', cron: branch === 'main' ? '*/15 * * * *' : '0 * * * *' }, jitter: 15, target: { type: 'path', path: '/internal/schedules/maintenance', requestMethod: 'GET' }, scheduleId: 'accepted', state: 'inactive' }; verifySchedule(value, context, true); assert.throws(() => verifySchedule({ ...value, ownerId: 'other' }, context)); assert.throws(() => verifySchedule({ ...value, state: 'active' }, context, true)); } });
for (const fail of ['pause', 'mutation', 'none']) test(`maintenance restoration runs after ${fail}`, async () => { const calls = [], snapshot = { state: 'active' }; const controller = { snapshot: async () => snapshot, pause: async () => { calls.push('pause'); if (fail === 'pause') throw Error('pause uncertain'); }, restore: async observed => { assert.equal(observed, snapshot); calls.push('restore'); } }; const run = withMaintenanceRestoration(controller, async () => { calls.push('mutation'); if (fail === 'mutation') throw Error('uncertain SQL response'); return true; }); if (fail === 'none') assert.equal(await run, true); else await assert.rejects(run); assert.equal(calls.at(-1), 'restore'); });

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { initializeSpaceSchema, requestSchemaSchedule, SchemaScheduleError } from './initialize-space-schema.mjs';

function fullFlow(branch = 'dev', options = {}) {
  const env = { ...environment(branch), TANGLED_SCHEMA_TASK_WORKFLOW: options.workflow ?? workflow, PATH: process.env.PATH, HOME: process.env.HOME };
  const context = schemaContext(env), acceptedCommit = 'd'.repeat(40);
  const reports = [], calls = [], directories = [], oldURL = 'the-social-wire-web-accepted12-sam-clemente-s-team.vercel.app';
  const taskURL = 'the-social-wire-web-task12345-sam-clemente-s-team.vercel.app';
  const restoredURL = 'the-social-wire-web-restored12-sam-clemente-s-team.vercel.app';
  let clock = Date.UTC(2026, 11, 5), config, state = options.inactive ? 'inactive' : 'active', present = true, scheduleID = 'original-schedule', taskDeleted = false, mutated = 0, inspectedPause = false, restorePolls = 0;
  const services = [{ name: 'web', root: 'apps/web' }, { name: 'appview', root: 'services/appview', framework: 'go', entrypoint: 'cmd/appview/main.go', functions: { 'cmd/appview/main.go': { maxDuration: 300 } } }];
  const runtime = (id, url) => ({ id, url, projectId: project, teamId: team, readyState: 'READY', target: branch === 'main' ? 'production' : null, creator: { uid: 'accepted-user' }, gitMetadata: { commitRef: branch, commitSha: acceptedCommit }, services });
  const schedule = () => ({ name: 'maintenance', ownerId: team, projectId: project, namespace: 'default', source: 'static', timezone: 'UTC', expression: { type: 'cron', cron: branch === 'main' ? '*/15 * * * *' : '0 * * * *' }, jitter: 15, target: { type: 'path', path: '/internal/schedules/maintenance', requestMethod: 'GET' }, scheduleId: scheduleID, state });
  const stringify = value => JSON.stringify(value);
  const handleSchedule = action => {
      if (action === 'list') return stringify({ data: present ? [schedule()] : [] });
      if (action === 'inspect') { if (options.failPauseReadback && !inspectedPause && state === 'inactive') { inspectedPause = true; throw new Error('Pause result uncertain'); } if (!present) throw new Error('Schedule missing'); return stringify({ schedule: schedule() }); }
      if (action === 'disable' || action === 'enable') { state = action === 'disable' ? 'inactive' : 'active'; return stringify({ schedule: schedule() }); }
      throw new Error(`Unexpected schedule action ${action}`);

  };
  const execute = (name, args, settings = {}) => {
    calls.push({ name, args: [...args] });
    if (name === 'git') {
      if (args[0] === 'rev-parse') return args.at(-1) === 'HEAD^{tree}' ? 'f'.repeat(40) : revision;
      if (args[0] === 'status') return '';
      if (args[0] === 'remote' && args[1] === 'get-url') return 'https://tangled.org/samclemente.me/the-social-wire';
      if (args[0] === 'ls-remote') return `${revision}\trefs/heads/${branch}`;
      if (args[0] === 'show') return 'identical initializer source';
      if (args[0] === 'clone') { if (options.failSourceArchive) throw Object.assign(new Error('opaque'), { code: 'ENOENT' }); const archive = args.at(-1); directories.push(archive.slice(0, -'/source'.length)); mkdirSync(archive, { recursive: true }); writeFileSync(join(archive, 'vercel.ts'), 'removed by task archive'); }
      return '';
    }
    assert.equal(name, 'vercel');
    if (args[0] === 'api') {
      const path = new URL(args[1], 'https://api.vercel.com').pathname;
      const method = args[args.indexOf('--method') + 1];
      assert.equal(args.includes('--dangerously-skip-permissions'), method === 'DELETE', 'permission bypass is restricted to DELETE');
      if (path === `/v9/projects/${project}`) return stringify({ id: project, accountId: options.badProject ? 'other-team' : team, name: 'the-social-wire-web', rootDirectory: null, ssoProtection: { deploymentType: 'all_except_custom_domains' } });
      if (path.startsWith(`/v9/projects/${project}/domains/`)) return stringify({ name: path.split('/').at(-1), projectId: project, verified: true, gitBranch: options.badDomain ? 'dev' : 'chore/remove-editorial-feeds' });
      if (path.startsWith('/v4/aliases/')) return stringify({ alias: path.split('/').at(-1), projectId: project, deploymentId: options.concurrentRelease && mutated ? 'dpl_newrelease' : 'dpl_accepted' });
      if (path === '/v13/deployments' && method === 'POST') {
        assert.equal(new URL(args[1], 'https://api.vercel.com').searchParams.get('forceNew'), '1');
        const body = JSON.parse(readFileSync(args[args.indexOf('--input') + 1], 'utf8'));
        assert.deepEqual(body, { deploymentId: 'dpl_accepted', name: 'the-social-wire-web', meta: { action: 'redeploy' }, ...(branch === 'main' ? { target: 'production' } : {}), autoAssignCustomDomains: false });
        present = true; scheduleID = 'restored-schedule'; state = 'active';
        return stringify({ id: 'dpl_restored' });
      }
      if (path === '/v13/deployments/dpl_restored') { restorePolls++; return stringify({ ...runtime('dpl_restored', restoredURL), ...(options.restoredIdentity ?? {}), ...(options.restoreNeverReady || options.restoreQueued && restorePolls === 1 ? { readyState: 'BUILDING' } : {}) }); }
      if (path === '/v2/deployments/dpl_restored/aliases') return stringify({ aliases: options.restoredAliases ? ['unexpected.example'] : [] });
      if (path === '/v13/deployments/dpl_accepted') return stringify(runtime('dpl_accepted', oldURL));
      if (path === `/v13/deployments/${restoredURL}`) return stringify(runtime('dpl_restored', restoredURL));
      if (path === `/v13/deployments/${taskURL}` || path === '/v13/deployments/dpl_task' && method === 'GET') return stringify({ id: 'dpl_task', url: taskURL, projectId: project, teamId: team, readyState: 'READY', target: context.target === 'production' ? 'production' : null, creator: { uid: 'accepted-user' }, gitMetadata: { commitRef: branch, commitSha: revision }, meta: { tangledCommitSha: revision, tangledPipelineId: context.pipeline, tangledVerificationPipelineId: context.verificationPipeline, spaceSchemaTask: config.env.APPVIEW_ADDITIVE_SCHEMA, spaceSchemaChallengeHash: config.env.SPACE_SCHEMA_CHALLENGE_HASH }, services: [config.services['space-schema-initializer']].map(service => ({ ...service, name: 'space-schema-initializer' })), env: ['TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN'], ...(path === '/v13/deployments/dpl_task' ? options.cleanupIdentity ?? {} : {}) });
      if (path === '/v2/deployments/dpl_task/aliases') return stringify({ aliases: options.cleanupAliases && mutated ? ['unexpected.example'] : [] });
      if (path === '/v13/deployments/dpl_task' && method === 'DELETE') { if (options.failDelete) throw new Error('opaque deletion failure'); taskDeleted = true; if (options.deleteRemovesSchedule) present = false; return options.emptyDelete ? '' : stringify(options.deleteReceipt ?? { uid: 'dpl_task', state: 'DELETED' }); }
      throw new Error(`Unexpected API ${path}`);
    }
    if (args[0] === 'schedules') assert.fail('Schedule CLI user discovery must never run');
    if (args[0] === 'deploy') {
      config = JSON.parse(readFileSync(join(settings.cwd, 'vercel.json'), 'utf8'));
      if (branch === 'dev') assert.equal(args.includes('--skip-domain'), false, 'Preview deploy must not receive unsupported skip-domain');
      assert.equal(config.schedules.maintenance.schedule, branch === 'main' ? '*/15 * * * *' : '0 * * * *');
      if (options.failDeploy) throw new Error('Task deployment failed');
      if (options.disappear) present = false;
      if (options.reactivate) state = 'active';
      return `https://${taskURL}`;
    }
    if (args[0] === 'redeploy') assert.fail('Redeploy CLI has no supported domain-suppression flag');
    if (args[0] === 'curl') {
      const file = args[args.indexOf('--data-binary') + 1].slice(1), body = JSON.parse(readFileSync(file, 'utf8'));
      if (body.action === 'initialize') { mutated++; if (options.failSQL) throw new Error('SQL result uncertain'); }
      assert.equal(state, 'inactive'); assert.equal(clock >= Date.UTC(2026, 11, 5) + 300_000, true, 'drain precedes SQL');
      return stringify({ environment: context.appEnv, revision, schema: config.env.APPVIEW_ADDITIVE_SCHEMA, initialized: body.action === 'initialize', ready: true });
    }
    throw new Error(`Unexpected CLI ${args[0]}`);
  };
  const request = async raw => {
    const url = new URL(raw);
    if (url.origin === 'https://vercel-schedules.com') {
      const suffix = url.pathname.split('/').at(-1);
      const action = suffix === 'schedules' ? 'list' : suffix === 'maintenance' ? 'inspect' : suffix;
      calls.push({ name: 'schedule-http', args: ['schedule-http', action] });
      if (options.scheduleHTTPStatus) return Response.json({ error: { code: 'forbidden', message: 'opaque' } }, { status: options.scheduleHTTPStatus });
      return new Response(handleSchedule(action), { status: 200 });
    }
    if (url.pathname === '/_internal/space-schema-initialize') return new Response(null, { status: 403 });
    const id = url.searchParams.get('pipeline');
    if (id === context.verificationPipeline) return Response.json({ id, repo, commit: revision, trigger: { $type: 'org.tangled.ci.trigger.manual', repo, ref: `refs/heads/${branch}`, commit: revision }, workflows: (options.workflow === marketWorkflow ? ['ci.yml'] : ['verify-go.yml', 'verify-appview-image.yml', 'verify-web.yml']).map(id => ({ id, status: 'success', definition: { id, source: { $type: 'org.tangled.ci.defs#fileSource', repo, commit: revision, path: `.tangled/workflows/${id}` } } })) });
    if (id === 'dev-task') return Response.json(pipeline(id, 'dev', dev, 'success', options.developmentWorkflow ?? context.workflow));
    return Response.json(pipeline(context.pipeline, branch, revision, 'running', context.workflow));
  };
  return { run: () => initializeSpaceSchema({ environment: env, execute, request, sleep: async ms => { clock += ms; }, now: () => clock, report: value => reports.push(value) }), calls, reports,
    state: () => ({ state, present, taskDeleted, mutated, directories, config }) };
}
for (const branch of ['dev', 'main']) test(`full ${branch} task preserves dispatcher, uses correct argv and restores maintenance`, async () => {
  const f = fullFlow(branch), receipt = await f.run(); assert.equal(receipt.initialized, true); assert.equal(f.state().mutated, 1); assert.equal(f.state().taskDeleted, true); assert.equal(f.state().state, 'active'); assert.equal(f.calls.some(call => call.args[0] === 'redeploy'), false); for (const path of f.state().directories) assert.equal(existsSync(path), false);
});
for (const branch of ['dev', 'main']) test(`full ${branch} task restores retained source when static schedule disappears`, async () => {
  const f = fullFlow(branch, { disappear: true, inactive: true }); await f.run(); assert.equal(f.state().state, 'inactive'); assert.equal(f.state().present, true); assert.equal(f.calls.filter(call => call.args[0] === 'api' && call.args.includes('POST')).length, 1); assert.equal(f.state().taskDeleted, true);
});
test('recovery refuses a topology switch even at the same revision and duration', async () => {
  const entrypoint = 'Dockerfile.appview.accepted';
  const services = [{ name: 'web', root: 'apps/web' }, { name: 'appview', root: 'services/appview', runtime: 'container', entrypoint, functions: { [entrypoint]: { maxDuration: 300 } } }];
  const flow = fullFlow('dev', { disappear: true, restoredIdentity: { services } });
  await assert.rejects(flow.run(), /stopped during maintenance-restore/);
  assert.equal(flow.reports.at(-1).restorationRequired, true);
});
for (const failure of ['failSQL', 'failDeploy', 'failPauseReadback']) test(`full task restores maintenance after ${failure} without SQL replay`, async () => {
  const f = fullFlow('dev', { [failure]: true }); await assert.rejects(f.run()); assert.equal(f.state().state, 'active'); assert.equal(f.state().mutated, failure === 'failSQL' ? 1 : 0); if (failure === 'failSQL') assert.equal(f.state().taskDeleted, true); for (const path of f.state().directories) assert.equal(existsSync(path), false);
});
for (const invalid of ['badProject', 'badDomain']) test(`full task blocks ${invalid} before pausing or deploying`, async () => {
  const f = fullFlow('dev', { [invalid]: true }); await assert.rejects(f.run()); assert.equal(f.calls.some(call => ['deploy', 'redeploy', 'schedule-http'].includes(call.args[0])), false); assert.equal(f.state().mutated, 0);
});
test('full task re-pauses a dispatcher reactivated during platform deployment reconciliation', async () => {
  const f = fullFlow('dev', { reactivate: true }); await f.run(); assert.equal(f.calls.filter(call => call.args[0] === 'schedule-http' && call.args[1] === 'disable').length, 2); assert.equal(f.state().state, 'active');
});


test('full failed SQL task emits sanitized recovery receipt with exact maintenance identity', async () => {
  const f = fullFlow('main', { failSQL: true }); await assert.rejects(f.run());
  const receipt = f.reports.at(-1); assert.equal(receipt.failedPhase, 'initialize'); assert.equal(receipt.mutationResultUncertain, true); assert.equal(receipt.restorationRequired, false); assert.equal(receipt.maintenance.scheduleID, 'original-schedule'); assert.equal(receipt.maintenance.priorState, 'active'); assert.equal(receipt.maintenance.acceptedDeploymentID, 'dpl_accepted'); assert.equal(JSON.stringify(receipt).includes('opaque'), false);
});
test('concurrent release refuses unsafe restoration but records the exact paused dispatcher for recovery', async () => {
  const f = fullFlow('main', { concurrentRelease: true }); await assert.rejects(f.run());
  const receipt = f.reports.at(-1); assert.equal(receipt.concurrentRelease, true); assert.equal(receipt.restorationRequired, true); assert.equal(receipt.restorationAttempted, true); assert.equal(receipt.maintenance.scheduleID, 'original-schedule'); assert.equal(receipt.maintenance.acceptedCommit, 'd'.repeat(40)); assert.equal(f.state().state, 'inactive');
});


for (const branch of ['dev', 'main']) for (const action of ['inspect', 'list', 'disable', 'enable']) test(`${branch} ${action} transport binds exact authenticated provider and track without CLI discovery`, async () => {
  const context = schemaContext(environment(branch)); let calls = 0;
  await requestSchemaSchedule(action, context, 'creator_123', { token: 'private-token', request: async (input, options) => {
    calls++; const url = new URL(input);
    assert.equal(url.origin, 'https://vercel-schedules.com');
    assert.equal(url.pathname, action === 'list' ? '/v1/schedules' : `/v1/schedules/maintenance${['disable', 'enable'].includes(action) ? `/${action}` : ''}`);
    assert.deepEqual(Object.fromEntries(url.searchParams), { teamId: team, projectId: project, namespace: 'default', ...(branch === 'main' ? { env: 'production' } : { branch: 'dev', user: 'creator_123' }), ...(action === 'list' ? { limit: '100' } : {}) });
    assert.equal(options.method, ['disable', 'enable'].includes(action) ? 'POST' : 'GET'); assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer private-token'); assert.equal(options.headers['x-vss-client'], 'cli'); assert.ok(options.signal instanceof AbortSignal); assert.equal(options.body, undefined);
    return Response.json({ state: 'inactive' });
  } }); assert.equal(calls, 1);
});
test('schedule transport exposes only whitelisted HTTP error codes and never credentials or provider text', async () => {
  const context = schemaContext(environment('dev'));
  for (const code of ['forbidden', 'private-token']) await assert.rejects(requestSchemaSchedule('disable', context, 'creator', { token: 'private-token', request: async () => Response.json({ error: { code, message: 'private-token' } }, { status: 403 }) }), error => {
    assert.ok(error instanceof SchemaScheduleError); assert.deepEqual(error.safeFailure, { category: 'http-error', status: 403, ...(code === 'forbidden' ? { code } : {}) }); assert.equal(`${error.stack}${JSON.stringify(error)}`.includes('private-token'), false); return true;
  });
});
test('schedule network timeout is bounded/sanitized and mutations are never retried', async () => {
  let calls = 0; await assert.rejects(requestSchemaSchedule('disable', schemaContext(environment('main')), 'creator', { token: 'private-token', request: async () => { calls++; throw new DOMException('private-token', 'TimeoutError'); } }), error => error.safeFailure.category === 'request-timeout' && !JSON.stringify(error).includes('private-token')); assert.equal(calls, 1);
});
test('schedule transport rejects oversized, malformed and non-object bodies', async () => {
  const context = schemaContext(environment('dev'));
  for (const response of [new Response('bad-json'), Response.json([]), new Response('small', { headers: { 'content-length': '2097153' } }), new Response(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(2097153)); controller.close(); } }))]) await assert.rejects(requestSchemaSchedule('list', context, 'creator', { token: 'private-token', request: async () => response }), error => error instanceof SchemaScheduleError);
});
test('snapshot HTTP failure records its exact phase/status/code before pause and SQL', async () => {
  const f = fullFlow('dev', { scheduleHTTPStatus: 403 }); await assert.rejects(f.run()); const receipt = f.reports.at(-1);
  assert.equal(receipt.failedPhase, 'maintenance-snapshot'); assert.deepEqual(receipt.failure, { category: 'http-error', status: 403, code: 'forbidden' }); assert.equal(receipt.restorationRequired, false); assert.equal(receipt.mutationAttempted, false); assert.equal(f.state().state, 'active'); assert.equal(JSON.stringify(receipt).includes('opaque'), false);
});
test('already inactive maintenance restoration performs no redundant state mutation', async () => {
  const f = fullFlow('dev', { inactive: true }); await f.run(); assert.equal(f.calls.some(call => call.args[0] === 'schedule-http' && ['disable', 'enable'].includes(call.args[1])), false); assert.equal(f.state().state, 'inactive');
});


test('source archive failures retain a precise phase and whitelisted code without private diagnostics', async () => {
  const f = fullFlow('dev', { failSourceArchive: true }); await assert.rejects(f.run());
  const receipt = f.reports.at(-1); assert.equal(receipt.failedPhase, 'source-archive'); assert.deepEqual(receipt.failure, { category: 'filesystem-or-system-failed', code: 'ENOENT' }); assert.equal(receipt.mutationAttempted, false); assert.equal(receipt.restorationRequired, false); assert.equal(JSON.stringify(receipt).includes('opaque'), false);
});

for (const options of [{ failDelete: true }, { emptyDelete: true }, { deleteReceipt: { uid: 'dpl_other', state: 'DELETED' } }, { deleteReceipt: { uid: 'dpl_task', state: 'READY' } }]) test(`cleanup failure preserves its phase after restoration: ${JSON.stringify(options)}`, async () => {
  const f = fullFlow('dev', options);
  await assert.rejects(f.run(), /task-cleanup/);
  const receipt = f.reports.at(-1);
  assert.equal(receipt.failedPhase, 'task-cleanup');
  assert.equal(receipt.mutationConfirmed, true);
  assert.equal(receipt.restored, true);
  assert.equal(receipt.restorationRequired, false);
  assert.equal(f.state().mutated, 1);
  assert.equal(f.state().state, 'active');
});
for (const cleanupIdentity of [{ projectId: 'other' }, { teamId: 'other' }, { creator: { uid: 'other' } }, { id: 'dpl_other' }, { url: 'other.example' }, { meta: {} }]) test(`cleanup revalidates task ownership and provenance: ${JSON.stringify(cleanupIdentity)}`, async () => {
  const f = fullFlow('dev', { cleanupIdentity });
  await assert.rejects(f.run(), /task-cleanup/);
  assert.equal(f.calls.some(call => call.args.includes('DELETE')), false);
  assert.equal(f.reports.at(-1).restored, true);
});
test('cleanup refuses tasks that acquired aliases', async () => {
  // The post-initialize alias guard fails first; cleanup must still refuse deletion.
  const f = fullFlow('dev', { cleanupAliases: true });
  await assert.rejects(f.run());
  assert.equal(f.calls.some(call => call.args.includes('DELETE')), false);
  assert.equal(f.reports.at(-1).restored, true);
});

for (const options of [{ restoredIdentity: { creator: { uid: 'other' } } }, { restoredIdentity: { gitMetadata: { commitRef: 'dev', commitSha: '0'.repeat(40) } } }, { restoredIdentity: { services: [] } }, { restoredIdentity: { readyState: 'ERROR' } }, { restoreNeverReady: true }, { restoredAliases: true }]) test(`retained runtime recovery rejects unsafe or unready result: ${JSON.stringify(options)}`, async () => {
  const f = fullFlow('main', { disappear: true, ...options });
  await assert.rejects(f.run());
  assert.equal(f.reports.at(-1).restored, false);
  assert.equal(f.reports.at(-1).restorationRequired, true);
  assert.equal(f.state().mutated, 1);
  assert.equal(f.calls.filter(call => call.args[0] === 'api' && call.args.includes('POST')).length, 1);
});

for (const branch of ['dev', 'main']) test(`task deletion removes dispatcher and recovery waits for readiness without alias movement: ${branch}`, async () => {
  const f = fullFlow(branch, { deleteRemovesSchedule: true, restoreQueued: true, inactive: true });
  await f.run();
  assert.equal(f.reports.at(-1).restored, true);
  assert.equal(f.state().state, 'inactive');
  assert.equal(f.calls.filter(call => call.args[0] === 'api' && call.args.includes('POST')).length, 1);
  assert.equal(f.calls.filter(call => call.args[1]?.startsWith('/v13/deployments/dpl_restored?')).length, 2);
});

test('missing Development proof commit is fetched once by validated SHA from canonical origin before tree comparison', () => {
  const context = schemaContext(environment('main')), receipt = pipeline('dev-task', 'dev', dev, 'success'), calls = [];
  let fetched = false;
  const readGit = args => {
    calls.push(args);
    if (args[0] === 'cat-file') { if (!fetched) throw new Error('missing shallow object'); return ''; }
    if (args[0] === 'remote') return 'https://tangled.org/samclemente.me/the-social-wire';
    if (args[0] === 'fetch') { assert.deepEqual(args, ['fetch', '--no-tags', 'origin', dev]); fetched = true; return ''; }
    assert.equal(fetched, true); return 'e'.repeat(40);
  };
  assert.equal(verifyDevelopmentReceipt(receipt, context, readGit), dev);
  assert.equal(calls.filter(args => args[0] === 'fetch').length, 1);
  assert.equal(calls.filter(args => args[0] === 'cat-file').length, 2);
});
for (const bad of [pipeline('dev-task', 'dev', '--upload-pack=unsafe', 'success'), pipeline('other', 'dev', dev, 'success'), pipeline('dev-task', 'main', dev, 'success'), pipeline('dev-task', 'dev', dev, 'failed'), { ...pipeline('dev-task', 'dev', dev, 'success'), repo: 'other' }]) test(`invalid Development proof cannot trigger Git reads or fetch: ${bad.id}/${bad.commit}/${bad.trigger.ref}/${bad.workflows[0].status}/${bad.repo}`, () => {
  assert.throws(() => verifyDevelopmentReceipt(bad, schemaContext(environment('main')), () => assert.fail('invalid proof must not reach Git')));
});
test('missing Development proof refuses a substituted Git origin', () => {
  const calls = [];
  assert.throws(() => verifyDevelopmentReceipt(pipeline('dev-task', 'dev', dev, 'success'), schemaContext(environment('main')), args => {
    calls.push(args);
    if (args[0] === 'cat-file') throw new Error('missing');
    if (args[0] === 'remote') return 'https://example.com/other';
    assert.fail('substituted origin must not be fetched');
  }), /canonical Tangled origin/);
  assert.equal(calls.some(args => args[0] === 'fetch'), false);
});
test('present Development proof objects need no fetch', () => {
  const calls = [];
  verifyDevelopmentReceipt(pipeline('dev-task', 'dev', dev, 'success'), schemaContext(environment('main')), args => { calls.push(args); return 'e'.repeat(40); });
  assert.equal(calls.some(args => args[0] === 'fetch'), false);
});

for (const branch of ['dev', 'main']) test(`market initializer verifies its own ${branch} receipt`, async () => {
  const runner = fullFlow(branch, { workflow: marketWorkflow });
  const receipt = await runner.run();
  assert.equal(receipt.schema, 'market-data-cache-v1');
  assert.equal(runner.state().mutated, 1);
  assert.equal(runner.state().config.env.APPVIEW_ADDITIVE_SCHEMA, receipt.schema);
});

test('a Development Spaces workflow cannot authorize a Production market migration', async () => {
  const runner = fullFlow('main', { workflow: marketWorkflow, developmentWorkflow: workflow });
  await assert.rejects(runner.run(), /provenance/);
  assert.equal(runner.state().mutated, 0);
});
