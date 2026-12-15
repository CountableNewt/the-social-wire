import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { activateCandidate, assertCurrentBranch, command, commandFailureClass, deploy, deploymentArguments, deploymentContext, deploymentTargets, findPushVerificationPipeline, pipelineVerified, prepareSourceArchive, requiredWorkflows, unifiedWorkflow, verificationShards, releaseWorkflow, verifyCandidate, verifyPreviewDomainStaging, verifyWorkflowProvenance, waitForVerification } from './tangled-deploy.mjs';

const sha = 'a'.repeat(40), repo = 'did:plc:k5ntnrs3u7ttf2zzdod4bdln';
const environment = {
  TANGLED_REF: 'refs/heads/dev', TANGLED_REF_NAME: 'dev', TANGLED_SHA: sha,
  TANGLED_PIPELINE_KIND: 'manual', TANGLED_PIPELINE_ID: '3mdeploy', TANGLED_REPO_REPO_DID: repo,
  TANGLED_INPUT_VERIFICATION_PIPELINE_ID: '3mverification',
  TANGLED_SPINDLE_URL: 'https://spindle.tangled.network', TANGLED_VERCEL_TOPOLOGY: 'split',
  VERCEL_WEB_PROJECT_ID: 'prj_web', VERCEL_APPVIEW_PROJECT_ID: 'prj_appview', VERCEL_ORG_ID: 'team_owner',
};
const context = deploymentContext(environment);
const brandingAsset = '/_next/static/media/icon.a12b34c5.png';
const loginHTML = `<html><body><img alt="" width="56" height="56" decoding="async" data-nimg="1" class="rounded-2xl" src="${brandingAsset}"/><h1>The Social Wire</h1></body></html>`;

function pipeline(overrides = {}) {
  return { id: context.verificationPipeline, repo, commit: sha,
    trigger: { $type: 'org.tangled.event.push', repo, ref: 'refs/heads/dev', newSha: sha },
    workflows: requiredWorkflows.map(id => ({ id, status: 'success', definition: { id,
      source: { $type: 'org.tangled.ci.defs#fileSource', repo, commit: sha, path: `.tangled/workflows/${id}` } } })), ...overrides };
}

test('verification is sharded, releases are protected, and manual recovery remains available', () => {
  const workflows = '../../.tangled/workflows/';
  const source = id => readFileSync(new URL(workflows + id, import.meta.url), 'utf8');
  for (const id of verificationShards.keys()) {
    const yaml = source(id);
    assert.match(yaml, /event: pull_request/);
    assert.match(yaml, /event: push/);
    assert.ok(yaml.includes('node scripts/ci/tangled-ci.mjs shard ' + id));
    assert.equal(yaml.includes('event: manual'), id === unifiedWorkflow);
  }
  assert.match(source(releaseWorkflow), /event: manual\n    branch: \[main, dev\]/);
  assert.match(source(releaseWorkflow), /event: push\n    branch: \[main, dev\]/);
  assert.doesNotMatch(source(releaseWorkflow), /pull_request/);
  assert.match(source(releaseWorkflow), /node scripts\/ci\/tangled-ci.mjs release/);
  for (const id of ['deploy.yml', 'pilot-atcr.yml']) {
    assert.match(source(id), /event: manual/);
    assert.doesNotMatch(source(id), /event: push|event: pull_request/);
  }
});

test('deployment context requires manual release, explicit verification selection and protected branch', () => {
  for (const override of [
    { TANGLED_PIPELINE_KIND: 'push' }, { TANGLED_PIPELINE_KIND: 'pull_request' }, { TANGLED_PIPELINE_SOURCE: 'did:plc:fork' },
    { TANGLED_REF: 'refs/tags/dev' }, { TANGLED_REF_NAME: 'feature/anything' },
    { TANGLED_VERCEL_TOPOLOGY: undefined }, { TANGLED_SPINDLE_URL: 'http://spindle.example' },
    { TANGLED_SPINDLE_URL: 'https://user:password@spindle.example' }, { TANGLED_SHA: 'HEAD' },
    ...[undefined, '', 'other/pipeline', 'pipeline?repo=other', 'x'.repeat(129)].map(value => ({ TANGLED_INPUT_VERIFICATION_PIPELINE_ID: value })),
  ]) assert.throws(() => deploymentContext({ ...environment, ...override }));
  assert.equal(deploymentContext({ ...environment, TANGLED_REF: 'refs/heads/main', TANGLED_REF_NAME: 'main' }).target, 'production');
  assert.equal(context.target, 'preview');
  assert.equal(context.pipeline, '3mdeploy');
  assert.equal(context.verificationPipeline, '3mverification');
});

test('only the deploy runner accepts canonical branch pushes and always selects the current pipeline', () => {
  const push = { ...environment, TANGLED_PIPELINE_KIND: 'push' };
  delete push.TANGLED_INPUT_VERIFICATION_PIPELINE_ID;
  for (const branch of ['main', 'dev']) {
    const env = { ...push, TANGLED_REF: `refs/heads/${branch}`, TANGLED_REF_NAME: branch };
    assert.throws(() => deploymentContext(env), /trigger/, 'Schema and pilot consumers remain manual-only.');
    const selected = deploymentContext(env, { allowPush: true });
    assert.equal(selected.kind, 'push');
    assert.equal(selected.verificationPipeline, selected.pipeline);
    const trigger = { $type: 'org.tangled.event.push', repo, ref: env.TANGLED_REF, newSha: sha };
    const evidence = pipeline({ id: selected.pipeline, trigger });
    evidence.workflows.push({ id: 'deploy.yml', status: 'running' });
    assert.equal(pipelineVerified(evidence, selected), true);
    assert.throws(() => pipelineVerified({ ...evidence, id: 'another' }, selected));
    assert.throws(() => pipelineVerified({ ...evidence, trigger: { ...trigger, $type: 'org.tangled.ci.trigger.manual', commit: sha } }, selected));
    assert.throws(() => pipelineVerified({ ...evidence, trigger: { ...trigger, newSha: 'b'.repeat(40) } }, selected));
    evidence.workflows[0].status = 'pending';
    assert.equal(pipelineVerified(evidence, selected), false);
    evidence.workflows[0].status = 'failed';
    assert.throws(() => pipelineVerified(evidence, selected), /did not succeed/);
  }
  for (const override of [
    { TANGLED_INPUT_VERIFICATION_PIPELINE_ID: 'another' }, { TANGLED_REPO_REPO_DID: 'did:plc:other' },
    { TANGLED_PIPELINE_SOURCE: 'did:plc:fork' }, { TANGLED_SPINDLE_URL: 'https://other.example.org' },
    { TANGLED_PIPELINE_KIND: 'pull_request' }, { TANGLED_REF: 'refs/tags/dev' }, { TANGLED_SHA: 'dev' },
  ]) assert.throws(() => deploymentContext({ ...push, ...override }, { allowPush: true }));
});

test('requires every exact selected-pipeline file definition and successful status', () => {
  assert.equal(pipelineVerified(pipeline(), context), true);
  for (const override of [{ id: context.pipeline }, { id: 'other-pipeline' }, { repo: 'did:plc:other' }, { commit: 'b'.repeat(40) },
    { sourceRepo: 'did:plc:fork' }, { trigger: { $type: 'org.tangled.event.pullRequest' } }, { workflows: [] }]) {
    assert.throws(() => pipelineVerified(pipeline(override), context));
  }
  for (const modify of [
    p => p.workflows.push(p.workflows[0]),
    p => { p.workflows[0].definition.source.repo = 'did:plc:fork'; },
    p => { p.workflows[0].definition.source.commit = 'b'.repeat(40); },
    p => { p.workflows[0].definition.source.path = '.tangled/workflows/weaker.yml'; },
    p => { p.workflows[0].definition.source.$type = 'org.tangled.ci.defs#externalSource'; },
    p => { p.workflows[0].definition.id = 'different'; },
  ]) {
    const p = pipeline(); modify(p); assert.throws(() => pipelineVerified(p, context));
  }
  for (const status of ['failed', 'blocked', 'timeout', 'cancelled', 'unknown']) {
    const p = pipeline(); p.workflows[0].status = status; assert.throws(() => pipelineVerified(p, context));
  }
  for (const status of ['pending', 'scheduled', 'running']) {
    const p = pipeline(); p.workflows[0].status = status; assert.equal(pipelineVerified(p, context), false);
  }
});

test('manual releases accept selected push or manual verification only for the same protected revision', () => {
  for (const trigger of [
    { $type: 'org.tangled.event.push', repo, ref: 'refs/heads/dev', newSha: sha },
    { $type: 'org.tangled.ci.trigger.manual', repo, ref: 'refs/heads/dev', commit: sha },
  ]) {
    assert.equal(pipelineVerified(pipeline({ trigger }), context), true);
    for (const override of [{ ref: undefined }, { ref: 'refs/heads/main' }, { ref: 'refs/heads/feature/dev' },
      { repo: 'did:plc:fork' }, { $type: 'org.tangled.event.pullRequest' },
      trigger.newSha ? { newSha: 'b'.repeat(40) } : { commit: 'b'.repeat(40) }]) {
      assert.throws(() => pipelineVerified(pipeline({ trigger: { ...trigger, ...override } }), context));
    }
  }
});

test('verification polling is bounded, public and waits through pending checks', async () => {
  let requests = 0, sleeps = 0;
  const request = async (url, options) => {
    assert.equal(url.origin, 'https://spindle.tangled.network');
    assert.equal(url.searchParams.get('pipeline'), context.verificationPipeline);
    assert.equal(url.searchParams.get('repo'), repo);
    assert.equal(options.redirect, 'error');
    assert.deepEqual(options.headers, { Accept: 'application/json', Connection: 'close' });
    const p = pipeline();
    if (requests++ === 0) p.workflows[0].status = 'running';
    return new Response(JSON.stringify(p));
  };
  const evidence = await waitForVerification(context, { request, attempts: 2, intervalMS: 0, sleep: async () => { sleeps++; } });
  assert.deepEqual(evidence, { complete: true, trigger: pipeline().trigger });
  assert.equal(requests, 2); assert.equal(sleeps, 1);
  await assert.rejects(waitForVerification(context, { attempts: 181 }));
  await assert.rejects(waitForVerification(context, { attempts: 1, request: async () => new Response('denied', { status: 401 }) }));
  await assert.rejects(waitForVerification(context, { attempts: 1, request: async () => new Response('x'.repeat(1024 * 1024 + 1)) }));
  const pending = pipeline(); pending.workflows[0].status = 'pending';
  let pendingRequests = 0;
  await assert.rejects(waitForVerification(context, { attempts: 1, request: async () => { pendingRequests++; return new Response(JSON.stringify(pending)); },
    sleep: async () => assert.fail('An incomplete selected pipeline must not be waited on during release.') }), /not completed/);
  assert.equal(pendingRequests, 1);
});

test('verification retries transport failures without retrying rejected pipeline evidence', async () => {
  let requests = 0;
  await waitForVerification(context, { attempts: 1, sleep: async ms => assert.equal(ms, 200), request: async () => {
    if (++requests === 1) throw new TypeError('fetch failed');
    return new Response(JSON.stringify(pipeline()));
  } });
  assert.equal(requests, 2);
  requests = 0;
  await assert.rejects(waitForVerification(context, { attempts: 1, sleep: async () => {}, request: async () => {
    requests++; throw new Error('private transport detail', { cause: { code: 'ECONNRESET' } });
  } }), /^Error: Spindle verification request failed \(code ECONNRESET\)\.$/);
  assert.equal(requests, 2);
  for (const response of [new Response('', { status: 401 }), new Response(JSON.stringify(pipeline({ commit: 'b'.repeat(40) })))]) {
    requests = 0;
    await assert.rejects(waitForVerification(context, { attempts: 1, request: async () => { requests++; return response; },
      sleep: async () => assert.fail('Rejected evidence must not be retried.') }));
    assert.equal(requests, 1);
  }
});

test('accepts the unified ci.yml verification workflow and rejects forged or failed unified runs', () => {
  const unified = (status = 'success', overrides = {}) => ({
    id: context.verificationPipeline, repo, commit: sha,
    trigger: { $type: 'org.tangled.event.push', repo, ref: 'refs/heads/dev', newSha: sha },
    workflows: [...verificationShards.keys()].map(id => ({ id, status, definition: { id,
      source: { $type: 'org.tangled.ci.defs#fileSource', repo, commit: sha, path: `.tangled/workflows/${id}` } } })),
    ...overrides,
  });
  assert.equal(pipelineVerified(unified('success'), context), true);
  assert.equal(pipelineVerified(unified('running'), context), false);
  assert.equal(pipelineVerified(unified('pending'), context), false);
  for (const status of ['failed', 'blocked', 'timeout', 'cancelled', 'unknown']) {
    assert.throws(() => pipelineVerified(unified(status), context));
  }
  for (const id of verificationShards.keys()) {
    const incomplete = unified('success');
    incomplete.workflows = incomplete.workflows.filter(workflow => workflow.id !== id);
    assert.throws(() => pipelineVerified(incomplete, context));
    const failed = unified('success');
    failed.workflows.find(workflow => workflow.id === id).status = 'failed';
    assert.throws(() => pipelineVerified(failed, context));
  }
  const manual = unified('success');
  manual.trigger = { $type: 'org.tangled.ci.trigger.manual', repo, ref: 'refs/heads/dev', commit: sha };
  manual.workflows = manual.workflows.filter(workflow => workflow.id === unifiedWorkflow);
  assert.equal(pipelineVerified(manual, context), true);
  const forged = unified('success');
  forged.workflows[0].definition.source.path = '.tangled/workflows/forged.yml';
  assert.throws(() => pipelineVerified(forged, context), /provenance/);
  const duplicate = unified('success');
  duplicate.workflows.push(duplicate.workflows[0]);
  assert.throws(() => pipelineVerified(duplicate, context), /ambiguous/);

  const running = unified('running');
  const verified = verifyWorkflowProvenance(running, context, unifiedWorkflow);
  assert.equal(verified.workflow.status, 'running');
  assert.equal(verified.trigger.newSha, sha);
  assert.throws(() => verifyWorkflowProvenance(unified('failed'), context, unifiedWorkflow), /did not succeed/);
});

test('verifiedLocally deploys in-pipeline without polling Spindle while preserving main parity guards', async () => {
  for (const branch of ['dev', 'main']) {
    const fixture = artifactReleaseFixture({ branch });
    try {
      const env = { ...fixture.env, TANGLED_PIPELINE_KIND: 'push' };
      delete env.TANGLED_INPUT_VERIFICATION_PIPELINE_ID;
      const receipt = await deploy({
        cwd: fixture.cwd, environment: env, execute: fixture.execute, verifyImport: fixture.verifyImport,
        verifiedLocally: true, verifiedTrigger: fixture.pushEvidence.trigger,
        inspect: async () => assert.fail('verifiedLocally must not inspect Spindle again'),
        wait: async () => assert.fail('verifiedLocally must not poll Spindle'),
      });
      assert.equal(receipt.verificationPipeline, env.TANGLED_PIPELINE_ID);
      assert.equal(receipt.deployments[0].id, 'dpl_candidate');
      if (branch === 'main') assert.equal(fixture.calls.find(call => call.tool === process.execPath)?.args[2], fixture.sourceCommit);
    } finally { fixture.cleanup(); }
  }
  const mainFixture = artifactReleaseFixture({ branch: 'main' });
  try {
    const env = { ...mainFixture.env, TANGLED_PIPELINE_KIND: 'push' };
    delete env.TANGLED_INPUT_VERIFICATION_PIPELINE_ID;
    await assert.rejects(deploy({
      cwd: mainFixture.cwd, environment: env, execute: mainFixture.execute, verifyImport: mainFixture.verifyImport,
      verifiedLocally: true, verifiedTrigger: undefined,
    }), /verified protected pipeline evidence/);
  } finally { mainFixture.cleanup(); }
});

test('stale branch revision cannot deploy', () => {
  assertCurrentBranch(context, () => `${sha}\trefs/heads/dev\n`);
  for (const response of ['', `${'b'.repeat(40)}\trefs/heads/dev`, `${sha}\trefs/heads/main`, `${sha}\trefs/heads/dev\n${sha}\trefs/heads/main`]) {
    assert.throws(() => assertCurrentBranch(context, () => response));
  }
});

test('release checks the selected completed verification once before any Vercel action', async () => {
  const fixture = artifactReleaseFixture();
  try {
    let waits = 0;
    await assert.rejects(deploy({ cwd: fixture.cwd, environment: fixture.env, execute: fixture.execute,
      wait: async (selected, options) => {
        waits++;
        assert.equal(selected.pipeline, '3mdeploy');
        assert.equal(selected.verificationPipeline, '3mverification');
        assert.deepEqual(options, { attempts: 1, intervalMS: 0 });
        const pending = pipeline({ commit: fixture.releaseCommit, repo: fixture.manifest.repository, trigger: { $type: 'org.tangled.event.push', repo: fixture.manifest.repository, ref: 'refs/heads/dev', newSha: fixture.releaseCommit } });
        for (const workflow of pending.workflows) { workflow.definition.source.commit = fixture.releaseCommit; workflow.definition.source.repo = fixture.manifest.repository; }
        pending.workflows[0].status = 'running';
        await waitForVerification(selected, { ...options, request: async () => new Response(JSON.stringify(pending)),
          sleep: async () => assert.fail('Release must fail immediately for pending verification.') });
      },
    }), /not completed/);
    assert.equal(waits, 1);
    assert.ok(fixture.calls.every(call => call.tool === 'git'));
  } finally { fixture.cleanup(); }
});

test('split deployment requires old split config and cannot activate root consolidation', () => {
  const targets = deploymentTargets(context, environment, { exists: () => true });
  assert.deepEqual(targets.map(t => t.project), ['prj_appview', 'prj_web']);
  assert.throws(() => deploymentTargets(context, environment, { exists: () => false }), /do not activate consolidation implicitly/);
  assert.throws(() => deploymentTargets(context, { ...environment, VERCEL_APPVIEW_PROJECT_ID: 'prj_web' }, { exists: () => true }));
  assert.deepEqual(deploymentTargets({ ...context, topology: 'consolidated' }, environment, { exists: () => true }).map(t => t.project), ['prj_web']);
});

test('consolidated Development staging requires independently verified frozen domain bindings', () => {
  const consolidated = { ...context, topology: 'consolidated' };
  const target = deploymentTargets(consolidated, environment, { exists: () => true })[0];
  const calls = [];
  const request = (_tool, args) => {
    calls.push(args);
    const domain = new URL(args[1], 'https://api.vercel.com').pathname.split('/domains/')[1];
    return JSON.stringify({ name: domain, projectId: target.project, verified: true, gitBranch: 'chore/remove-editorial-feeds' });
  };
  verifyPreviewDomainStaging(target, consolidated, environment, request);
  assert.deepEqual(calls.map(args => args[1]), target.domains.map(domain => `/v9/projects/prj_web/domains/${domain}?teamId=team_owner`));
  for (const override of [{ name: 'other.example' }, { projectId: 'prj_other' }, { verified: false },
    ...[undefined, null, 'dev', 'main'].map(gitBranch => ({ gitBranch }))]) {
    assert.throws(() => verifyPreviewDomainStaging(target, consolidated, environment, () => JSON.stringify({
      name: target.domains[0], projectId: target.project, verified: true, gitBranch: 'chore/remove-editorial-feeds', ...override,
    })), /before staging/);
  }
  for (const excluded of [context, { ...consolidated, branch: 'main', target: 'production' }]) {
    verifyPreviewDomainStaging(target, excluded, environment, () => assert.fail('Split and Production releases do not use Preview domain staging.'));
  }
});

test('misbound Development domains prevent every build or deployment command', async () => {
  const fixture = artifactReleaseFixture({ domainOverride: { gitBranch: 'dev' } });
  try {
    await assert.rejects(deploy({ cwd: fixture.cwd, environment: fixture.env, execute: fixture.execute, verifyImport: fixture.verifyImport, wait: async () => {} }), /before staging/);
    assert.ok(!fixture.calls.some(call => ['pull', 'build', 'deploy'].includes(call.args[0])));
    assert.ok(fixture.calls.some(call => call.args[0] === 'api' && call.args[1].includes('/domains/testing.thesocialwire.app')));
  } finally { fixture.cleanup(); }
});

test('deployment arguments preserve target and metadata while disabling schema initialization', () => {
  const args = deploymentArguments(context, { project: 'prj_web' });
  assert.ok(!args.includes('--skip-domain'));
  assert.ok(args.includes('preview'));
  assert.ok(args.includes(`tangledCommitSha=${sha}`));
  assert.ok(args.includes(`tangledPipelineId=${context.pipeline}`));
  assert.ok(args.includes(`tangledVerificationPipelineId=${context.verificationPipeline}`));
  assert.ok(args.includes('githubDeployment=1'));
  assert.ok(args.includes('githubCommitRef=dev'));
  assert.ok(!args.includes('--git-source'));
  assert.ok(args.includes('APP_ENV=dev'));
  assert.ok(args.includes('VERCEL_GIT_COMMIT_REF=dev'));
  assert.equal(args.filter(arg => arg === 'DEPLOY_SCHEMA_INITIALIZATION=false').length, 2);
  assert.ok(!args.some(arg => /TOKEN|SECRET/.test(arg)));
  const productionArgs = deploymentArguments({ ...context, target: 'production', appEnv: 'prod', branch: 'main' }, { project: 'prj_web' });
  assert.ok(productionArgs.includes('--skip-domain'));
  assert.ok(!productionArgs.some(arg => /githubDeployment|githubCommitRef/.test(arg)));
});

test('command execution supports inherited output and fails without leaking child diagnostics', () => {
  assert.equal(command(process.execPath, ['-e', 'process.exit(0)']), '');
  assert.equal(command(process.execPath, ['-e', 'process.stdout.write("captured")'], { capture: true }), 'captured');
  assert.throws(() => command(process.execPath, ['-e', 'process.stderr.write("private diagnostic");process.exit(1)'], { capture: true }), error => !error.message.includes('private diagnostic'));
});

test('private source clone preserves generic Git branch and exact source revision', () => {
  const directory = mkdtempSync(join(tmpdir(), 'tangled-deploy-git-'));
  const source = join(directory, 'source'), archive = join(directory, 'archive');
  const git = (args, cwd = directory) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const execute = (tool, args, options = {}) => command(tool, args, { ...options, capture: true });
  try {
    git(['init', '-q', source]);
    git(['config', 'user.email', 'ci@example.invalid'], source);
    git(['config', 'user.name', 'CI Fixture'], source);
    git(['remote', 'add', 'origin', 'https://tangled.org/example.test/repo'], source);
    writeFileSync(join(source, 'tracked.txt'), 'source\n');
    git(['add', 'tracked.txt'], source); git(['commit', '-qm', 'fixture'], source);
    const expected = git(['rev-parse', 'HEAD'], source);
    prepareSourceArchive(source, archive, { sha: expected, branch: 'dev' }, process.env, execute);
    assert.equal(git(['rev-parse', '--abbrev-ref', 'HEAD'], archive), 'dev');
    assert.equal(git(['rev-parse', 'HEAD'], archive), expected);
    assert.equal(git(['rev-parse', 'HEAD^{tree}'], archive), git(['rev-parse', 'HEAD^{tree}'], source));
    assert.equal(git(['remote', 'get-url', 'origin'], archive), 'https://tangled.org/example.test/repo');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('candidate smoke requires provider readiness, exact generic Git metadata and same-origin OAuth', () => {
  const candidate = { name: 'web', project: 'prj_web', url: 'https://candidate.vercel.app', archive: '/private/archive', environment: { VERCEL_TOKEN: 'scoped', VERCEL_ORG_ID: 'team_owner' } };
  const details = { id: 'dpl_verified', projectId: 'prj_web', readyState: 'READY', meta: { gitCommitRef: 'dev', gitCommitSha: sha } };
  const calls = [];
  const execute = (tool, args, options) => {
    assert.equal(tool, 'vercel'); assert.equal(options.environment.VERCEL_TOKEN, 'scoped');
    calls.push(args);
    if (args[0] === 'api') return JSON.stringify(details);
    if (args[1] === '/') return '<html>Web</html>';
    if (args[1] === '/login') return loginHTML;
    if (args[1] === brandingAsset) return '200 image/png';
    return JSON.stringify({ client_id: `${candidate.url}/oauth-client-metadata.json`, redirect_uris: [`${candidate.url}/callback`] });
  };
  assert.equal(verifyCandidate(candidate, context, execute), 'dpl_verified');
  assert.ok(calls.some(args => args[0] === 'curl' && args[1] === '/oauth-client-metadata.json'));
  assert.ok(calls.some(args => args[0] === 'curl' && args[1] === brandingAsset));
  for (const override of [{ id: undefined }, { id: 'dpl_invalid/path' }, { projectId: 'prj_other' }, { readyState: 'ERROR' }, { target: 'production' }, { meta: { gitCommitRef: 'main', gitCommitSha: sha } }, { meta: { gitCommitRef: 'dev', gitCommitSha: 'b'.repeat(40) } }]) {
    assert.throws(() => verifyCandidate(candidate, context, () => JSON.stringify({ ...details, ...override })));
  }
  assert.throws(() => verifyCandidate(candidate, { ...context, target: 'production' }, () => JSON.stringify(details)));
  assert.throws(() => verifyCandidate(candidate, context, (tool, args, options) => args[0] === 'api' ? JSON.stringify(details) : args[1] === '/' ? '<html>Web</html>' : JSON.stringify({ client_id: 'https://production.example/oauth-client-metadata.json', redirect_uris: ['https://production.example/callback'] })));
});

test('login smoke loads each rendered branding resource once and never requests another origin', () => {
  const candidate = { name: 'web', project: 'prj_web', url: 'https://candidate.vercel.app', archive: '/private/archive', environment: { VERCEL_ORG_ID: 'team_owner' } };
  const details = { id: 'dpl_verified', projectId: candidate.project, readyState: 'READY', meta: { gitCommitRef: 'dev', gitCommitSha: sha } };
  const requests = [];
  const execute = (html, broken, imageStatus = '200 image/png') => (_tool, args) => {
    if (args[0] === 'api') return JSON.stringify(details);
    requests.push(args[1]);
    if (args[1] === '/oauth-client-metadata.json') return JSON.stringify({ client_id: `${candidate.url}/oauth-client-metadata.json`, redirect_uris: [`${candidate.url}/callback`] });
    if (args[1] === '/login') return html;
    if (args[1] === broken) throw new Error('resource returned 404');
    if (args[1] !== '/') {
      assert.deepEqual(args.slice(-4), ['--output', '/dev/null', '--write-out', '%{http_code} %{content_type}']);
      return imageStatus;
    }
    return 'fixture';
  };
  verifyCandidate(candidate, context, execute(loginHTML + loginHTML));
  assert.equal(requests.filter(path => path === brandingAsset).length, 1);
  const optimized = `/_next/image?url=${encodeURIComponent(brandingAsset)}&w=128&q=75`;
  assert.throws(() => verifyCandidate(candidate, context, execute(`<img alt="" src="${optimized.replaceAll('&', '&amp;')}"/>`, optimized)), /resource returned 404/);
  assert.ok(requests.includes(optimized));
  for (const response of ['302 image/png', '200 text/html', '200 application/octet-stream']) {
    assert.throws(() => verifyCandidate(candidate, context, execute(loginHTML, undefined, response)), /HTTP 200 with an image content type/);
  }
  for (const html of ['<html>No logo</html>', '<img data-src="/icons/social-wire-icon-light-192.png"/>',
    '<img src="https://outside.example/logo.png"/>', '<img src="//outside.example/logo.png"/>', '<img src="data:image/png;base64,test"/>']) {
    requests.length = 0;
    assert.throws(() => verifyCandidate(candidate, context, execute(html)), /branding image|candidate origin/);
    assert.ok(requests.every(path => ['/', '/oauth-client-metadata.json', '/login'].includes(path)));
  }
});

test('missing login logo or broken rendered asset prevents the release from activating domains', async () => {
  for (const missing of [true, false]) {
    const fixture = artifactReleaseFixture({ login: () => missing ? '<html>Missing logo</html>' : loginHTML,
      branding: () => { throw new Error('resource returned 404'); } });
    try {
      await assert.rejects(deploy({ cwd: fixture.cwd, environment: fixture.env, execute: fixture.execute, verifyImport: fixture.verifyImport, wait: async () => {} }),
        missing ? /branding image/ : /resource returned 404/);
      assert.equal(fixture.calls.filter(call => call.args[0] === 'deploy').length, 1);
      assert.equal(fixture.calls.filter(call => call.args[0] === 'api' && call.args[3] === 'POST').length, 0);
    } finally { fixture.cleanup(); }
  }
});

test('candidate aliases use the verified deployment ID, explicit team and private domain-only body files', async () => {
  const archive = mkdtempSync(join(tmpdir(), 'tangled-alias-'));
  mkdirSync(join(archive, '.vercel'), { mode: 0o700 });
  const candidate = { id: 'dpl_verified', project: 'prj_web', archive, domains: ['testing.thesocialwire.app', 'api.testing.thesocialwire.app'], environment: { VERCEL_ORG_ID: 'team_owner', VERCEL_TOKEN: 'scoped' } };
  const bodies = [], paths = [];
  let branchChecks = 0;
  try {
    await activateCandidate(candidate, context, (tool, args, options) => {
      assert.equal(tool, 'vercel');
      assert.equal(options.environment.VERCEL_TOKEN, 'scoped');
      assert.equal(options.cwd, archive);
      if (args[3] === 'GET') {
        const domain = new URL(args[1], 'https://api.vercel.com').pathname.slice('/v4/aliases/'.length);
        return JSON.stringify({ alias: domain, deploymentId: candidate.id, projectId: candidate.project });
      }
      assert.deepEqual(args.slice(0, 4), ['api', '/v2/deployments/dpl_verified/aliases?teamId=team_owner', '--method', 'POST']);
      assert.equal(args[4], '--input');
      const body = args[5]; paths.push(body);
      assert.equal(statSync(body).mode & 0o777, 0o600);
      bodies.push(JSON.parse(readFileSync(body, 'utf8')));
      return '{}';
    }, { beforeMutation: () => { branchChecks++; } });
    assert.deepEqual(bodies, candidate.domains.map(alias => ({ alias })));
    assert.equal(branchChecks, candidate.domains.length);
    for (const path of paths) assert.equal(existsSync(path), false);
    await assert.rejects(activateCandidate(candidate, context, () => { throw new Error('request failed'); }), /request failed/);
    assert.equal(existsSync(join(archive, '.vercel/alias-0.json')), false);
    await assert.rejects(activateCandidate(candidate, context, () => assert.fail('A moved branch cannot assign an alias.'), {
      beforeMutation: () => { throw new Error('branch moved'); },
    }), /branch moved/);
    await activateCandidate(candidate, context, (_tool, args) => {
      if (args[3] === 'POST') throw new Error('already assigned');
      const domain = new URL(args[1], 'https://api.vercel.com').pathname.slice('/v4/aliases/'.length);
      return JSON.stringify({ alias: domain, deploymentId: candidate.id, projectId: candidate.project });
    });
    for (const override of [{ deploymentId: 'dpl_other' }, { projectId: 'prj_other' }, { alias: 'other.example' }]) {
      await assert.rejects(activateCandidate(candidate, context, (_tool, args) => args[3] === 'POST' ? '{}' : JSON.stringify({
        alias: candidate.domains[0], deploymentId: candidate.id, projectId: candidate.project, ...override,
      })), /does not point/);
    }
  } finally {
    rmSync(archive, { recursive: true, force: true });
  }
});

test('candidate promotion observes documented alias completion and actual Production mappings', async () => {
  const candidate = { id: 'dpl_verified', project: 'prj_web', archive: '/private/archive', environment: { VERCEL_ORG_ID: 'team_owner' } };
  const production = { ...context, target: 'production', branch: 'main' };
  const domains = ['thesocialwire.app', 'www.thesocialwire.app', 'api.thesocialwire.app'];
  const domainPage = { domains: [...domains.map(name => ({ name, projectId: candidate.project, verified: true, gitBranch: null })),
    { name: 'testing.thesocialwire.app', projectId: candidate.project, verified: true, gitBranch: 'chore/remove-editorial-feeds' }] };
  // The actual project API exposes targets.production, with no lastAliasRequest.
  const project = { id: candidate.project, accountId: 'team_owner', targets: {
    production: { id: candidate.id, teamId: 'team_owner', target: 'production' },
  } };
  const complete = { aliases: domains.map(alias => ({ alias, id: `alias-${alias}`, status: 'completed' })), pagination: { next: null } };
  const calls = [];
  let statusReads = 0, sleeps = 0;
  const response = (args, overrides = {}) => {
    if (args[1].includes('/domains?')) return JSON.stringify(overrides.domainPage ?? domainPage);
    if (args[3] === 'POST') return '';
    if (args[1].includes('/promote/aliases?')) return JSON.stringify(overrides.status ?? complete);
    if (args[1].startsWith('/v4/aliases/')) {
      const alias = new URL(args[1], 'https://api.vercel.com').pathname.slice('/v4/aliases/'.length);
      return JSON.stringify({ alias, deploymentId: candidate.id, projectId: candidate.project, ...overrides.alias });
    }
    return JSON.stringify(overrides.project ?? project);
  };
  await activateCandidate(candidate, production, (tool, args) => {
    assert.equal(tool, 'vercel'); calls.push(args);
    if (args[1].includes('/promote/aliases?') && statusReads++ === 0) return response(args, { status: { aliases: domains.map(alias => ({ alias, status: 'pending' })) } });
    return response(args);
  }, { attempts: 2, intervalMS: 0, sleep: async () => { sleeps++; } });
  assert.deepEqual(calls[0], ['api', '/v9/projects/prj_web/domains?teamId=team_owner&limit=100', '--method', 'GET']);
  assert.deepEqual(calls[1], ['api', '/v10/projects/prj_web/promote/dpl_verified?teamId=team_owner', '--method', 'POST']);
  assert.equal(calls.filter(args => args[1] === '/v1/projects/prj_web/promote/aliases?teamId=team_owner&limit=100').length, 2);
  assert.deepEqual(calls.slice(-3).map(args => args[1]), domains.map(domain => `/v4/aliases/${domain}?teamId=team_owner`));
  assert.equal(sleeps, 1);
  for (const overrides of [
    { project: { ...project, id: 'prj_other' } }, { project: { ...project, accountId: 'team_other' } },
    ...[{ id: 'dpl_other' }, { teamId: 'team_other' }, { target: 'preview' }].map(change => ({ project: { ...project, targets: { production: { ...project.targets.production, ...change } } } })),
    ...['pending', 'failed', 'unknown'].map(status => ({ status: { aliases: domains.map(alias => ({ alias, status })) } })),
    { status: { aliases: [] } }, { status: { ...complete, pagination: { next: 123 } } },
    { status: { aliases: [...complete.aliases, { alias: 'generated.vercel.app', status: 'pending' }] } },
    { status: { aliases: [...complete.aliases, complete.aliases[0]] } },
    ...[{ deploymentId: 'dpl_other' }, { projectId: 'prj_other' }, { alias: 'other.example' }].map(alias => ({ alias })),
    { domainPage: { ...domainPage, pagination: { next: 123 } } },
    { domainPage: { domains: [{ ...domainPage.domains[0], verified: false }] } },
  ]) {
    await assert.rejects(activateCandidate(candidate, production, (_tool, args) => response(args, overrides), { attempts: 1, intervalMS: 0 }));
  }
});

test('consolidated Preview aliases recheck frozen bindings before each explicit activation', async () => {
  const archive = mkdtempSync(join(tmpdir(), 'tangled-staged-alias-'));
  mkdirSync(join(archive, '.vercel'), { mode: 0o700 });
  const consolidated = { ...context, topology: 'consolidated' };
  const candidate = { ...deploymentTargets(consolidated, environment, { exists: () => true })[0],
    id: 'dpl_verified', archive, environment: { VERCEL_ORG_ID: 'team_owner', VERCEL_TOKEN: 'scoped' } };
  try {
    const calls = [];
    const request = (_tool, args) => {
      calls.push(args);
      const path = new URL(args[1], 'https://api.vercel.com').pathname;
      if (path.includes('/domains/')) return JSON.stringify({ name: path.split('/domains/')[1], projectId: candidate.project, verified: true, gitBranch: 'chore/remove-editorial-feeds' });
      if (args[3] === 'POST') {
        assert.deepEqual(JSON.parse(readFileSync(args[5], 'utf8')), { alias: candidate.domains[Math.floor(calls.length / 3)] });
        return '{}';
      }
      return JSON.stringify({ alias: path.slice('/v4/aliases/'.length), deploymentId: candidate.id, projectId: candidate.project });
    };
    await activateCandidate(candidate, consolidated, request);
    assert.deepEqual(calls.map(args => args[1]), candidate.domains.flatMap(domain => [
      `/v9/projects/prj_web/domains/${domain}?teamId=team_owner`,
      '/v2/deployments/dpl_verified/aliases?teamId=team_owner',
      `/v4/aliases/${domain}?teamId=team_owner`,
    ]));
    let mutations = 0;
    calls.length = 0;
    await assert.rejects(activateCandidate(candidate, consolidated, (_tool, args) => {
      if (args[1].includes('/domains/api.testing.')) return JSON.stringify({ name: candidate.domains[1], projectId: candidate.project, verified: true, gitBranch: 'dev' });
      if (args[3] === 'POST') mutations++;
      return request(_tool, args);
    }), /before staging/);
    assert.equal(mutations, 1);
  } finally {
    rmSync(archive, { recursive: true, force: true });
  }
});

test('invalid candidate identities prevent every alias or promotion request', async () => {
  const candidate = { id: 'dpl_verified', project: 'prj_web', environment: { VERCEL_ORG_ID: 'team_owner' } };
  for (const target of ['preview', 'production']) {
    for (const override of [{ id: undefined }, { id: 'dpl_invalid/path' }, { project: 'prj_invalid?teamId=other' }, { environment: { VERCEL_ORG_ID: 'team_invalid/path' } }]) {
      await assert.rejects(activateCandidate({ ...candidate, ...override }, { ...context, target }, () => assert.fail('Invalid candidates cannot change aliases or production.')));
    }
  }
});

test('READY backend candidates missing branch-scoped runtime variables fail before protected smoke requests', () => {
  const required = ['TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN', 'SCHEDULING_TURSO_DATABASE_URL', 'SCHEDULING_TURSO_AUTH_TOKEN',
    'DATABASE_BACKEND', 'RUNTIME_MODE', 'JOBS_RUNNER_MODE', 'JOBS_SECRET', 'CRON_SECRET', 'PDS_ATTESTATION_RECEIPT_SECRET',
    'SOCIAL_DRAFT_STORAGE_KEY', 'SCHEDULING_STORAGE_KEY', 'BLOB_READ_WRITE_TOKEN'];
  for (const name of ['appview', 'consolidated']) {
    const candidate = { name, project: 'prj_backend', url: 'https://candidate.vercel.app', archive: '/private/archive', environment: { VERCEL_ORG_ID: 'team_owner' } };
    const details = { id: 'dpl_verified', projectId: candidate.project, readyState: 'READY', meta: { gitCommitRef: 'dev', gitCommitSha: sha } };
    for (const env of [undefined, { TURSO_AUTH_TOKEN: 'private-value-must-not-be-read' }, ['APP_ENV', 'DATABASE_BACKEND', 'RUNTIME_MODE'],
      ...required.map(missing => required.filter(key => key !== missing))]) {
      const calls = [];
      const execute = (_tool, args) => { calls.push(args); return JSON.stringify({ ...details, env }); };
      assert.throws(() => verifyCandidate(candidate, context, execute), error => /missing required environment variable names/.test(error.message) && !error.message.includes('private-value'));
      assert.equal(calls.length, 1);
      assert.equal(calls[0][0], 'api');
    }
    if (name === 'consolidated') {
      for (const partial of [[], ['LATR_GATEWAY_CLIENT_ID'], ['LATR_GATEWAY_API_KEY'], ['LATR_IOS_PROXY_URL']]) {
        assert.throws(() => verifyCandidate(candidate, context, () =>
          JSON.stringify({ ...details, env: [...required, ...partial] })), /LATR_GATEWAY/);
      }
    }
    for (const credential of ['LATR_GATEWAY_CLIENT_CREDENTIAL', 'LATR_GATEWAY_OFFICIAL_CLIENT_CREDENTIALS']) {
      assert.throws(() => verifyCandidate(candidate, context, (_tool, args) =>
        args[0] === 'api' ? JSON.stringify({ ...details, env: [...required, credential] }) : '{}'), /scheduling metadata/);
    }
    const smokePaths = [];
    verifyCandidate(candidate, context, (_tool, args) => {
      if (args[0] === 'api') return JSON.stringify({ ...details, env: [...required, 'LATR_GATEWAY_CLIENT_ID', 'LATR_GATEWAY_API_KEY'] });
      smokePaths.push(args[1]);
      if (args[1] === '/oauth/scheduling/client-metadata.json') return JSON.stringify({ client_id: 'https://api.testing.thesocialwire.app' + args[1] });
      if (args[1] === '/login') return loginHTML;
      if (args[1] === brandingAsset) return '200 image/png';
      return args[1] === '/oauth-client-metadata.json'
        ? JSON.stringify({ client_id: `${candidate.url}/oauth-client-metadata.json`, redirect_uris: [`${candidate.url}/callback`] })
        : 'ready';
    });
    assert.deepEqual(smokePaths, name === 'appview' ? ['/readyz', '/oauth/scheduling/client-metadata.json'] : ['/readyz', '/oauth/scheduling/client-metadata.json', '/', '/oauth-client-metadata.json', '/login', brandingAsset]);
  }
});

const artifactProject = 'prj_LvFeZ9T0TFKITd8TmARy0a0sj8nV', artifactTeam = 'team_bkhdFggoSZpUiLHe0aLuShOR';
const artifactDigest = `sha256:${'c'.repeat(64)}`;
const artifactImage = `vcr.vercel.com/sam-clemente-s-team/the-social-wire-web/social-wire-appview@${artifactDigest}`;
const artifactSurfaces = ['appview'];
const artifactPlatformImages = Object.fromEntries(artifactSurfaces.map((surface, index) => [surface, `vcr.vercel.com/sam-clemente-s-team/the-social-wire-web/${surface}@sha256:${String(index).repeat(64)}`]));
const artifactNative = { regions: ['sfo1'], env: { RUNTIME_MODE: 'serverless', DATABASE_BACKEND: 'turso', JOBS_RUNNER_MODE: 'external' },
  services: { web: { framework: 'nextjs' }, ...Object.fromEntries(artifactSurfaces.map(surface => [surface, { root: 'services/appview', framework: 'go', entrypoint: `cmd/${surface}/main.go`, buildCommand: 'native build', functions: { [`cmd/${surface}/main.go`]: { maxDuration: 300, regions: ['sfo1'] } } }])) },
  rewrites: [{ source: '/v1/semble/(.*)', destination: { service: 'appview' } }], schedules: { maintenance: { schedule: '*/15 * * * *' } } };
const artifactRuntimeEnv = ['LATR_GATEWAY_CLIENT_CREDENTIAL', 'TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN', 'SCHEDULING_TURSO_DATABASE_URL', 'SCHEDULING_TURSO_AUTH_TOKEN', 'DATABASE_BACKEND', 'RUNTIME_MODE', 'JOBS_RUNNER_MODE', 'JOBS_SECRET', 'CRON_SECRET', 'PDS_ATTESTATION_RECEIPT_SECRET', 'SOCIAL_DRAFT_STORAGE_KEY', 'SCHEDULING_STORAGE_KEY', 'BLOB_READ_WRITE_TOKEN'];
const appUnauthorized = '{"error":{"message":"Missing Authorization header"}}\n401 application/json';
const xrpcUnauthorized = '{"error":"AuthRequired","message":"Missing Authorization header"}\n401 application/json';

const statusOnly = status => `{}\n${status} application/json`;

function artifactReleaseFixture({ branch = 'dev', withArtifact = true, artifactInput = false, developmentOverride = {}, routeResponse = appUnauthorized, xrpcResponse = xrpcUnauthorized, wrongArtifactMetadata = false,
  staleImageInputs = false, surfaceStatus = {}, domainOverride = {}, login = () => loginHTML, branding = () => '200 image/png' } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'tangled-artifact-release-'));
  const git = args => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const write = (path, value) => { mkdirSync(join(cwd, path, '..'), { recursive: true }); writeFileSync(join(cwd, path), value); };
  git(['init', '-q']); git(['config', 'user.email', 'ci@example.invalid']); git(['config', 'user.name', 'Fixture']);
  git(['remote', 'add', 'origin', 'https://tangled.org/samclemente.me/the-social-wire']);
  write('vercel.ts', 'source config\n'); write('scripts/render-vercel-config.ts', 'renderer\n');
  write('scripts/ci/development-parity.mjs', 'trusted guard fixture\n'); write('services/appview/internal/source.go', 'image source\n');
  git(['add', '.']); git(['commit', '-qm', 'accepted artifact source']);
  const sourceCommit = git(['rev-parse', 'HEAD']), sourceTree = git(['rev-parse', 'HEAD^{tree}']);
  const manifest = { version: 2, service: 'appview', repository: 'did:plc:k5ntnrs3u7ttf2zzdod4bdln', surfaces: artifactSurfaces, source: { commit: sourceCommit, tree: sourceTree, pipeline: 'accepted-pilot' },
    atcr: { image: `atcr.io/samclemente.me/social-wire-appview@${artifactDigest}`, digest: artifactDigest }, vcr: { image: artifactImage, digest: artifactDigest },
    development: { deploymentId: 'dpl_accepted', url: 'https://accepted.vercel.app', projectId: artifactProject, commit: sourceCommit, branch: 'dev', target: 'preview', readyState: 'READY', vcrImage: artifactImage, surfacesHealthy: true } };
  write(withArtifact && !artifactInput ? 'config/appview-container-artifact.json' : 'release-note.txt', withArtifact && !artifactInput ? JSON.stringify(manifest) : 'release record\n');
  git(['add', '.']); git(['commit', '-qm', 'reviewed release record']);
  // The push includes the release record and a second source-independent change.
  write('release-summary.txt', 'release verified\n');
  if (staleImageInputs) write('services/appview/internal/source.go', 'changed image source\n');
  git(['add', '.']); git(['commit', '-qm', 'include release summary']);
  const releaseCommit = git(['rev-parse', 'HEAD']);
  git(['update-ref', 'refs/remotes/origin/dev', releaseCommit]); git(['update-ref', 'refs/remotes/origin/main', sourceCommit]);
  const env = { ...environment, TANGLED_SHA: releaseCommit, TANGLED_REF_NAME: branch, TANGLED_REF: `refs/heads/${branch}`, TANGLED_REPO_REPO_DID: manifest.repository,
    TANGLED_VERCEL_TOPOLOGY: 'consolidated', VERCEL_WEB_PROJECT_ID: artifactProject, VERCEL_ORG_ID: artifactTeam, VERCEL_WEB_TOKEN: 'fixture-token', ...(artifactInput ? { TANGLED_INPUT_CONTAINER_ARTIFACT: JSON.stringify(manifest) } : {}) };
  const calls = []; let promoted = false;
  const execute = (tool, args, options = {}) => {
    calls.push({ tool, args, options });
    if (tool === 'git') {
      if (args[0] === 'ls-remote') return `${releaseCommit}\trefs/heads/${branch}`;
      if (args[0] === 'fetch') return '';
      return command(tool, args, { ...options, capture: true });
    }
    if (tool === process.execPath) return ''; // Existing parity guard invocation is asserted below.
    if (tool === 'bun') return JSON.stringify(artifactNative);
    assert.equal(tool, 'vercel');
    if (args[0] === 'build') {
      const config = JSON.parse(readFileSync(join(options.cwd, 'vercel.json'), 'utf8'));
      for (const surface of artifactSurfaces) {
        assert.equal(config.services[surface].runtime, 'container');
        assert.equal(config.services[surface].entrypoint, `Dockerfile.${surface}.accepted`);
        assert.equal(readFileSync(join(options.cwd, `services/appview/Dockerfile.${surface}.accepted`), 'utf8'), `FROM ${artifactImage}\nENV APPVIEW_SURFACE=${surface}\n`);
        const path = join(options.cwd, `.vercel/output/services/${surface}/functions/container.func`); mkdirSync(path, { recursive: true });
        writeFileSync(join(path, '.vc-config.json'), JSON.stringify({ runtime: 'container', handler: artifactPlatformImages[surface], maxDuration: 300, regions: ['sfo1'] }));
      }
      assert.deepEqual(config.schedules, artifactNative.schedules);
      assert.deepEqual(config.services.web, artifactNative.services.web);
      assert.deepEqual(config.rewrites, artifactNative.rewrites);
      assert.equal(config.env.BUILDX_NO_DEFAULT_ATTESTATIONS, undefined);
      return '';
    }
    if (args[0] === 'deploy') return 'https://candidate.vercel.app';
    if (args[0] === 'pull') return '';
    if (args[0] === 'curl') {
      if (args[1] === '/oauth/scheduling/client-metadata.json') return JSON.stringify({ client_id: (branch === 'main' ? 'https://api.thesocialwire.app' : 'https://api.testing.thesocialwire.app') + args[1] });
      if (args[1] === '/v1/semble/collections') return routeResponse;
      if (args[1] === '/xrpc/link.latr.bookmarks.listBookmarks') return xrpcResponse;
      if (args[1] === '/xrpc/app.thesocialwire.articleDraft.list') return statusOnly(surfaceStatus.publishing ?? 401);
      if (args[1] === '/v1/analytics/summary') return statusOnly(surfaceStatus.analytics ?? 401);
      if (args[1] === '/internal/cron/scheduling') return statusOnly(surfaceStatus.maintenance ?? 401);
      if (args[1] === '/oauth-client-metadata.json') return JSON.stringify({ client_id: 'https://candidate.vercel.app/oauth-client-metadata.json', redirect_uris: ['https://candidate.vercel.app/callback'] });
      if (args[1] === '/login') return login();
      if (args[1] === brandingAsset) return branding();
      return 'ready';
    }
    assert.equal(args[0], 'api'); const path = args[1];
    if (path.startsWith('/v13/deployments/dpl_accepted?')) return JSON.stringify({ id: 'dpl_accepted', projectId: artifactProject, url: 'accepted.vercel.app', target: null, readyState: 'READY', meta: { gitCommitRef: 'dev', gitCommitSha: sourceCommit, appviewImageSourceCommit: sourceCommit, appviewAtcrDigest: wrongArtifactMetadata ? `sha256:${'f'.repeat(64)}` : artifactDigest, appviewVcrDigest: artifactDigest }, ...developmentOverride });
    if (path.startsWith('/v13/deployments/')) return JSON.stringify({ id: 'dpl_candidate', projectId: artifactProject, readyState: 'READY', target: branch === 'main' ? 'production' : null, meta: { gitCommitRef: branch, gitCommitSha: releaseCommit }, env: artifactRuntimeEnv });
    if (path.includes('/domains/')) return JSON.stringify({ name: new URL(path, 'https://api.vercel.com').pathname.split('/domains/')[1], projectId: artifactProject, verified: true, gitBranch: 'chore/remove-editorial-feeds', ...domainOverride });
    if (path.includes('/domains?')) return JSON.stringify({ domains: [{ name: 'thesocialwire.app', projectId: artifactProject, verified: true, gitBranch: null }] });
    if (path.includes(`/promote/dpl_candidate`)) { promoted = true; return '{}'; }
    if (path.includes('/promote/aliases?')) return JSON.stringify({ aliases: [{ alias: 'thesocialwire.app', status: 'completed' }] });
    if (path.startsWith('/v9/projects/')) return JSON.stringify({ id: artifactProject, accountId: artifactTeam, rootDirectory: null,
      ...(promoted ? { targets: { production: { id: 'dpl_candidate', teamId: artifactTeam, target: 'production' } } } : {}) });
    if (path.startsWith('/v4/aliases/')) return JSON.stringify({ alias: new URL(path, 'https://api.vercel.com').pathname.slice('/v4/aliases/'.length), deploymentId: 'dpl_candidate', projectId: artifactProject });
    if (path.includes('/aliases?')) return '{}';
    assert.fail(`Unexpected API ${path}`);
  };
  const verifyImport = (accepted, images, options) => { calls.push({ tool: 'verify-import', args: [] }); assert.equal(accepted.commit, sourceCommit); assert.equal(accepted.service, 'appview'); assert.deepEqual(images, artifactPlatformImages); assert.equal(options.releaseSource.releaseCommit, releaseCommit); return { platformImages: { ...artifactPlatformImages }, platformImportVerified: true, applicationRebuilt: false }; };
  const pushEvidence = { complete: true, trigger: { $type: 'org.tangled.event.push', repo: manifest.repository, ref: `refs/heads/${branch}`, oldSha: sourceCommit, newSha: releaseCommit } };
  return { cwd, env, calls, manifest, sourceCommit, releaseCommit, execute, verifyImport, pushEvidence, cleanup: () => rmSync(cwd, { recursive: true, force: true }) };
}

test('reviewed artifact dispatch prebuilds every surface from the same digest for both release environments and preserves activation gates', async () => {
  for (const branch of ['dev', 'main']) {
    const fixture = artifactReleaseFixture({ branch, artifactInput: branch === 'main' });
    try {
      const receipt = await deploy({ cwd: fixture.cwd, environment: fixture.env, execute: fixture.execute, verifyImport: fixture.verifyImport, wait: async () => { fixture.calls.push({ tool: 'checks', args: [] }); return fixture.pushEvidence; } });
      assert.equal(receipt.containerArtifact.vcr.image, artifactImage);
      assert.deepEqual(receipt.deployments[0].platformImport.platformImages, artifactPlatformImages);
      assert.deepEqual(Object.keys(receipt.deployments[0].containerOutput), artifactSurfaces);
      assert.equal(receipt.containerArtifact.source.sourceCommit, fixture.sourceCommit);
      assert.equal(receipt.containerArtifact.source.releaseCommit, fixture.releaseCommit);
      const pull = fixture.calls.find(call => call.args[0] === 'pull');
      assert.ok(pull.args.includes(branch === 'dev' ? 'preview' : 'production'));
      assert.equal(pull.args.includes('--git-branch'), branch === 'dev');
      const deployed = fixture.calls.find(call => call.args[0] === 'deploy');
      assert.ok(deployed.args.includes('--archive=tgz'));
      assert.ok(deployed.args.includes('--prebuilt')); assert.ok(deployed.args.includes('PORT=8081'));
      assert.equal(deployed.args.includes('--skip-domain'), branch === 'main');
      assert.ok(deployed.args.includes(`appviewImageSourceCommit=${fixture.sourceCommit}`));
      for (const path of ['/v1/semble/collections', '/xrpc/app.thesocialwire.articleDraft.list', '/v1/analytics/summary', '/internal/cron/scheduling']) {
        const owned = fixture.calls.filter(call => call.args[0] === 'curl' && call.args[1] === path);
        assert.equal(owned.length, 2, `Previous Development and new candidate must both answer ${path}.`);
      }
      assert.ok(fixture.calls.findIndex(call => call.tool === 'checks') < fixture.calls.findIndex(call => call.args[0] === 'pull'));
      if (branch === 'main') assert.equal(fixture.calls.find(call => call.tool === process.execPath)?.args[2], fixture.sourceCommit);
    } finally { fixture.cleanup(); }
  }
});

test('push releases prepare their verified image while siblings run and check the branch after the upload gate', async () => {
  for (const branch of ['dev', 'main']) {
    const fixture = artifactReleaseFixture({ branch });
    try {
      const env = { ...fixture.env, TANGLED_PIPELINE_KIND: 'push' };
      delete env.TANGLED_INPUT_VERIFICATION_PIPELINE_ID;
      const receipt = await deploy({ cwd: fixture.cwd, environment: env, execute: fixture.execute, verifyImport: fixture.verifyImport,
        inspect: async ctx => {
          assert.equal(ctx.verificationPipeline, env.TANGLED_PIPELINE_ID);
          assert.ok(fixture.calls.every(call => call.tool === 'git'));
          return { ...fixture.pushEvidence, complete: false };
        },
        wait: async ctx => {
          assert.equal(ctx.verificationPipeline, env.TANGLED_PIPELINE_ID);
          assert.ok(fixture.calls.some(call => call.args[0] === 'build'));
          assert.ok(!fixture.calls.some(call => call.args[0] === 'deploy'));
          fixture.calls.push({ tool: 'checks-passed', args: [] });
        },
      });
      assert.equal(receipt.verificationPipeline, env.TANGLED_PIPELINE_ID);
      if (branch === 'main') assert.equal(fixture.calls.find(call => call.tool === process.execPath)?.args[2], fixture.sourceCommit);
      const index = fixture.calls.findIndex(call => call.tool === 'checks-passed');
      assert.equal(fixture.calls[index + 1].tool, 'git');
      assert.equal(fixture.calls[index + 1].args[0], 'ls-remote');
      assert.equal(fixture.calls[index + 2].args[0], 'deploy');
    } finally { fixture.cleanup(); }
  }
});

test('automatic and manual Production releases reject missing, invalid or empty push ranges before Vercel', async () => {
  const fixture = artifactReleaseFixture({ branch: 'main' });
  try {
    for (const kind of ['push', 'manual']) {
      const env = { ...fixture.env, TANGLED_PIPELINE_KIND: kind };
      if (kind === 'push') delete env.TANGLED_INPUT_VERIFICATION_PIPELINE_ID;
      for (const oldSha of [undefined, '', 'HEAD^', '0'.repeat(40), 'a'.repeat(64), fixture.releaseCommit]) {
        const evidence = { ...fixture.pushEvidence, trigger: { ...fixture.pushEvidence.trigger, oldSha } };
        await assert.rejects(deploy({ cwd: fixture.cwd, environment: env, execute: fixture.execute,
          inspect: async () => evidence, wait: async () => evidence }), /previous commit/);
      }
      await assert.rejects(deploy({ cwd: fixture.cwd, environment: env, execute: fixture.execute,
        inspect: async () => undefined, wait: async () => undefined }), /verified protected pipeline evidence/);
    }
    assert.ok(fixture.calls.every(call => call.tool === 'git'));
  } finally { fixture.cleanup(); }
});

test('manual Production release without a push record requires the exact commit to have reached Development', async () => {
  const fixture = artifactReleaseFixture({ branch: 'main' });
  const wait = async () => ({ complete: true, trigger: {
    $type: 'org.tangled.ci.trigger.manual', repo, ref: 'refs/heads/main', commit: fixture.releaseCommit,
  } });
  try {
    const attempt = () => deploy({ cwd: fixture.cwd, environment: fixture.env, execute: fixture.execute, verifyImport: fixture.verifyImport, wait });
    const setDevelopment = sha => execFileSync('git', ['update-ref', 'refs/remotes/origin/dev', sha], { cwd: fixture.cwd });
    setDevelopment(fixture.sourceCommit);
    await assert.rejects(attempt(), /exact release commit is in Development/);
    assert.ok(fixture.calls.every(call => call.tool === 'git'));
    setDevelopment(fixture.releaseCommit);
    const receipt = await attempt();
    assert.equal(receipt.deployments[0].id, 'dpl_candidate');
  } finally { fixture.cleanup(); }
});

test('invalid push evidence stops credentialed preparation and failed siblings stop deployment upload', async () => {
  for (const invalidAtStart of [true, false]) {
    const fixture = artifactReleaseFixture({ branch: 'dev' });
    try {
      const env = { ...fixture.env, TANGLED_PIPELINE_KIND: 'push' };
      delete env.TANGLED_INPUT_VERIFICATION_PIPELINE_ID;
      await assert.rejects(deploy({ cwd: fixture.cwd, environment: env, execute: fixture.execute, verifyImport: fixture.verifyImport,
        inspect: async () => { if (invalidAtStart) throw new Error('invalid provenance'); return false; },
        wait: async () => { throw new Error('failed sibling'); },
      }), invalidAtStart ? /invalid provenance/ : /failed sibling/);
      assert.equal(fixture.calls.some(call => call.tool === 'vercel'), !invalidAtStart);
      assert.ok(!fixture.calls.some(call => call.args[0] === 'deploy'));
    } finally { fixture.cleanup(); }
  }
});

test('suppresses default attestations only for the verified Vercel wrapper build', async () => {
  for (const branch of ['dev', 'main']) {
    const fixture = artifactReleaseFixture({ branch });
    // A caller's canonical-image policy must survive outside wrapper packaging.
    fixture.env.BUILDX_NO_DEFAULT_ATTESTATIONS = '0';
    let importedEnvironment;
    try {
      const receipt = await deploy({ cwd: fixture.cwd, environment: fixture.env, execute: fixture.execute,
        verifyImport: (...args) => { importedEnvironment = args[2].environment; return fixture.verifyImport(...args); },
        wait: async () => fixture.pushEvidence });
      const build = fixture.calls.find(call => call.tool === 'vercel' && call.args[0] === 'build');
      const pull = fixture.calls.find(call => call.tool === 'vercel' && call.args[0] === 'pull');
      assert.deepEqual(build.options.environment, { ...pull.options.environment, BUILDX_NO_DEFAULT_ATTESTATIONS: '1' });
      assert.notEqual(build.options.environment, pull.options.environment);
      for (const call of fixture.calls.filter(call => call.tool === 'vercel' && call.args[0] !== 'build')) {
        assert.equal(call.options.environment.BUILDX_NO_DEFAULT_ATTESTATIONS, '0');
      }
      assert.equal(importedEnvironment, fixture.env);
      assert.equal(importedEnvironment.BUILDX_NO_DEFAULT_ATTESTATIONS, '0');
      assert.equal(receipt.containerArtifact.atcr.digest, artifactDigest);
      assert.equal(receipt.containerArtifact.vcr.image, artifactImage);
      assert.equal(receipt.containerArtifact.source.sourceCommit, fixture.sourceCommit);
      assert.equal(receipt.deployments[0].platformImport.platformImportVerified, true);
      assert.equal(receipt.deployments[0].platformImport.applicationRebuilt, false);
    } finally { fixture.cleanup(); }
  }
});

test('failed Development source/readiness or non-application auth responses stop artifact release before any build or deployment', async () => {
  for (const options of [{ developmentOverride: { readyState: 'ERROR' } }, { developmentOverride: { meta: { gitCommitRef: 'main', gitCommitSha: sha } } },
    { wrongArtifactMetadata: true }, { xrpcResponse: appUnauthorized }, { surfaceStatus: { publishing: 502 } }, { surfaceStatus: { analytics: 404 } }, { surfaceStatus: { maintenance: 503 } }, { routeResponse: '<html>Deployment protection</html>\n401 text/html' }, { routeResponse: '{"error":"Unauthorized"}\n401 application/json' }]) {
    const fixture = artifactReleaseFixture(options);
    try {
      await assert.rejects(deploy({ cwd: fixture.cwd, environment: fixture.env, execute: fixture.execute, verifyImport: fixture.verifyImport, wait: async () => {} }));
      assert.ok(!fixture.calls.some(call => ['pull', 'build', 'deploy'].includes(call.args[0])));
    } finally { fixture.cleanup(); }
  }
});

test('a missing or outdated container pin skips Development and refuses Production before any verification or Vercel request', async () => {
  for (const options of [{ withArtifact: false }, { staleImageInputs: true }]) {
    for (const branch of ['dev', 'main']) {
      const fixture = artifactReleaseFixture({ ...options, branch });
      try {
        const run = () => deploy({ cwd: fixture.cwd, environment: fixture.env, execute: fixture.execute, verifyImport: fixture.verifyImport,
          inspect: async () => assert.fail('no verification'), wait: async () => assert.fail('no verification') });
        if (branch === 'dev') {
          const receipt = await run();
          assert.equal(receipt.skipped, true);
          assert.match(receipt.reason, /container pilot/);
        } else await assert.rejects(run(), /Production requires a container pin/);
        assert.ok(fixture.calls.every(call => call.tool === 'git'));
      } finally { fixture.cleanup(); }
    }
  }
});

test('command failures expose only fixed safe classifications from bounded diagnostics', () => {
  for (const [expected, diagnostic] of [
    ['upload_rate_limit', 'Too many requests (code: api-upload-free)'],
    ['registry_image_quota', 'VCR_IMAGE_LIMIT: maximum 50 images exceeded'],
    ['dns', 'getaddrinfo EAI_AGAIN registry.example'],
    ['network_timeout', 'fetch failed: ECONNRESET'],
    ['disk_space', 'no space left on device'],
    ['docker_daemon', 'Cannot connect to the Docker daemon'],
    ['vercel_auth', 'Error: No existing credentials found'],
    ['vercel_project', 'PROJECT_NOT_FOUND'],
    ['vercel_config', 'Invalid vercel.json configuration'],
    ['command_buffer', 'stdout maxBuffer length exceeded'],
    ['unknown', 'provider supplied an undocumented response'],
  ]) {
    for (const stream of ['stdout', 'stderr']) {
      assert.equal(commandFailureClass({ [stream]: Buffer.from(diagnostic) }), expected);
    }
  }
  assert.equal(commandFailureClass({ code: 'ETIMEDOUT' }), 'command_timeout');
  assert.equal(commandFailureClass({ code: 'ENOBUFS' }), 'command_buffer');
  assert.equal(commandFailureClass({ stderr: 'VCR_IMAGE_LIMIT' + 'x'.repeat(65536) }), 'unknown');
  assert.equal(commandFailureClass({ stdout: { toString() { throw new Error('must not stringify arbitrary values'); } } }), 'unknown');
});

test('classified child errors never expose secrets, provider text or an error cause', () => {
  const secret = 'PRIVATE_TOKEN_VALUE_NEVER_EMIT';
  const providerText = `VCR_IMAGE_LIMIT credentials=${secret} https://private.example/?signature=${secret}`;
  assert.throws(() => command(process.execPath, ['-e', `process.stderr.write(${JSON.stringify(providerText)}); process.exit(1)`], { capture: true }), error => {
    assert.match(error.message, /class registry_image_quota/);
    assert.ok(!error.message.includes(secret));
    assert.ok(!error.stack.includes(secret));
    assert.ok(!error.message.includes('private.example'));
    assert.equal(error.cause, undefined);
    assert.equal(error.stderr, undefined);
    assert.equal(error.stdout, undefined);
    return true;
  });
});


for (const operation of ['build', 'deploy']) test(`captured Vercel ${operation} failures retain bounded private output outside the archive`, () => {
  const directory = mkdtempSync(join(tmpdir(), 'release-private-build-test-'));
  const archive = join(directory, 'source'), bin = join(directory, 'bin');
  mkdirSync(archive); mkdirSync(bin);
  const secret = 'PRIVATE_BUILD_TOKEN_NEVER_EMIT';
  const stdout = `opaque provider output ${secret} https://private.example/?signature=${secret}`;
  const stderr = `opaque provider diagnostic ${secret}`;
  const tool = join(bin, 'vercel');
  writeFileSync(tool, `#!${process.execPath}\nif (process.env.FIXTURE_LARGE) process.stdout.write('x'.repeat(3 * 1024 * 1024)); else if (!process.env.FIXTURE_SILENT) { process.stdout.write(${JSON.stringify(stdout)}); process.stderr.write(${JSON.stringify(stderr)}); } process.exit(1);\n`, { mode: 0o755 });
  const environment = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  let diagnostic;
  try {
    assert.throws(() => command('vercel', [operation], { cwd: archive, environment, capture: true }), error => {
      diagnostic = /Private diagnostic: (.+)$/.exec(error.message)?.[1];
      assert.ok(diagnostic);
      assert.ok(relative(archive, diagnostic).startsWith('..'));
      assert.equal(statSync(diagnostic).mode & 0o777, 0o700);
      for (const [stream, expected] of [['stdout', stdout], ['stderr', stderr]]) {
        const path = join(diagnostic, `${stream}.log`);
        assert.equal(statSync(path).mode & 0o777, 0o600);
        assert.equal(readFileSync(path, 'utf8'), expected);
      }
      assert.ok(!error.message.includes(secret));
      assert.ok(!error.stack.includes(secret));
      assert.equal(error.cause, undefined);
      return true;
    });
    for (const options of [{ capture: true, args: ['api'] }, { capture: false, args: ['build'] }]) {
      assert.throws(() => command('vercel', options.args, { cwd: archive, environment: { ...environment, FIXTURE_SILENT: '1' }, capture: options.capture }), error => !error.message.includes('Private diagnostic:'));
    }
    let oversized;
    try {
      assert.throws(() => command('vercel', ['build'], { cwd: archive, environment: { ...environment, FIXTURE_LARGE: '1' }, capture: true }), error => {
        oversized = /Private diagnostic: (.+)$/.exec(error.message)?.[1];
        assert.ok(oversized);
        assert.ok(statSync(join(oversized, 'stdout.log')).size <= 2 * 1024 * 1024);
        assert.ok(statSync(join(oversized, 'stderr.log')).size <= 2 * 1024 * 1024);
        return true;
      });
    } finally { if (oversized) rmSync(oversized, { recursive: true, force: true }); }
    // A missing command cannot create private build output for unrelated tools.
    assert.throws(() => command('missing-release-test-tool', ['build'], { cwd: archive, environment, capture: true }), error => !error.message.includes('Private diagnostic:'));
  } finally {
    if (diagnostic) rmSync(diagnostic, { recursive: true, force: true });
    rmSync(directory, { recursive: true, force: true });
  }
});

test('manual releases locate the push verification pipeline for their exact protected revision', async () => {
  const push = (id, overrides = {}) => ({ id, repo, commit: sha, trigger: { $type: 'org.tangled.event.push', repo, ref: 'refs/heads/dev', oldSha: 'b'.repeat(40), newSha: sha }, ...overrides });
  const pages = [
    { cursor: 'next', pipelines: [
      { id: '3mmanual', repo, commit: sha, trigger: { $type: 'org.tangled.ci.trigger.manual', repo, ref: 'refs/heads/dev', commit: sha } },
      push('3mmain', { trigger: { $type: 'org.tangled.event.push', repo, ref: 'refs/heads/main', oldSha: 'b'.repeat(40), newSha: sha } }),
      push('3mother', { commit: 'c'.repeat(40) }),
    ] },
    { cursor: 'next', pipelines: [push('3mpush')] },
  ];
  const requested = [];
  const request = async url => {
    requested.push(url.searchParams.get('cursor'));
    assert.equal(url.origin + url.pathname, 'https://spindle.tangled.network/xrpc/org.tangled.ci.queryPipelines');
    return new Response(JSON.stringify(pages.shift()));
  };
  assert.equal(await findPushVerificationPipeline(environment, { request }), '3mpush');
  assert.deepEqual(requested, [null, 'next']);
  await assert.rejects(findPushVerificationPipeline(environment, { request: async () => new Response(JSON.stringify({ pipelines: [] })) }), /No push verification pipeline/);
  await assert.rejects(findPushVerificationPipeline({ ...environment, TANGLED_REPO_REPO_DID: 'did:plc:other' }, { request }), /canonical repository/);
  await assert.rejects(findPushVerificationPipeline({ ...environment, TANGLED_REF: 'refs/heads/feature' }, { request }), /main or dev branch/);
});

test('hosted release workflows all use the same verified Spindle', () => {
  const directory = '.tangled/workflows';
  const workflows = execFileSync('git', ['ls-files', directory], { encoding: 'utf8' }).trim().split('\n');
  const bound = workflows.filter(file => readFileSync(file, 'utf8').includes('TANGLED_SPINDLE_URL:'));
  assert.ok(bound.includes(directory + '/ci-release.yml'));
  for (const workflow of bound) {
    const matches = [...readFileSync(workflow, 'utf8').matchAll(/^\s*TANGLED_SPINDLE_URL:\s*(\S+)$/gm)];
    assert.deepEqual(matches.map(match => match[1]), [environment.TANGLED_SPINDLE_URL], workflow);
  }
});
