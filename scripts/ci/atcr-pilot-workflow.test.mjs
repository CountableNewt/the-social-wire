import assert from 'node:assert/strict';
import test from 'node:test';
import { pilotWorkflow } from './atcr-pilot-workflow.mjs';
const sha = 'a'.repeat(40), repo = 'did:plc:k5ntnrs3u7ttf2zzdod4bdln';
const environment = { PATH: '/bin', TANGLED_PIPELINE_KIND: 'manual', TANGLED_REF_NAME: 'dev', TANGLED_REF: 'refs/heads/dev', TANGLED_SHA: sha, TANGLED_REPO_REPO_DID: repo, TANGLED_PIPELINE_ID: 'pilot', TANGLED_INPUT_VERIFICATION_PIPELINE_ID: 'verify', TANGLED_SPINDLE_URL: 'https://spindle.tangled.network', TANGLED_VERCEL_TOPOLOGY: 'consolidated', ATCR_PUBLISH_HANDLE: 'samclemente.me', ATCR_APP_PASSWORD: 'secret', RELEASE_GITHUB_TOKEN: 'release-secret' };
const push = { ...environment, TANGLED_PIPELINE_KIND: 'push' };
delete push.TANGLED_INPUT_VERIFICATION_PIPELINE_ID;
const digest = `sha256:${'b'.repeat(64)}`;
const receipt = { version: 2, service: 'appview', environment: 'development', repository: repo, pipeline: 'pilot', commit: sha, tree: 'c'.repeat(40), digest, imageID: digest, image: `atcr.io/samclemente.me/social-wire-appview@${digest}`, deployment: 'not-deployed' };
const pinnedSource = 'd'.repeat(40);

function gitFixture({ diff = 'services/appview/internal/source.go' } = {}) {
  const calls = [];
  const execute = (tool, args, { env }) => {
    for (const secret of ['ATCR_APP_PASSWORD', 'RELEASE_GITHUB_TOKEN']) assert.equal(env[secret], undefined);
    calls.push([tool, ...args]);
    assert.equal(tool, 'git');
    if (args[0] === 'remote') return 'https://github.com/CountableNewt/the-social-wire';
    if (args[0] === 'diff') return diff;
    if (args[0] === 'rev-parse') return pinnedSource;
    return `${sha}\trefs/heads/dev`;
  };
  return { calls, execute };
}
const pinned = () => ({ source: { commit: pinnedSource } });

test('required exact-commit checks and current remote tip gate publication', async () => {
  let published = false;
  const { execute } = gitFixture();
  await assert.rejects(pilotWorkflow({ environment, execute, readArtifact: () => null, wait: async () => { throw new Error('verification incomplete'); }, publish: async () => { published = true; } }), /incomplete/);
  assert.equal(published, false);
  await assert.rejects(pilotWorkflow({ environment, readArtifact: () => null, execute: (tool, args) => args[0] === 'remote'
    ? `https://github.com/CountableNewt/the-social-wire.git` : `${sha}\trefs/heads/dev`,
    wait: async () => { throw new Error('verified hosted origin'); } }), /verified hosted origin/);
  await assert.rejects(pilotWorkflow({ environment, readArtifact: () => null, execute: () => 'fork', publish: async () => { published = true; } }), /canonical/);
  assert.equal(published, false);
  await assert.rejects(pilotWorkflow({ environment: { ...environment, TANGLED_REF_NAME: 'main' } }), /Development/);
  await assert.rejects(pilotWorkflow({ environment: { ...push, TANGLED_PIPELINE_KIND: 'pull_request' } }), /Development/);
});

test('a current pin makes every Development push a no-op before verification or publication', async () => {
  const { calls, execute } = gitFixture({ diff: '' });
  const result = await pilotWorkflow({ environment: push, execute, readArtifact: pinned,
    wait: async () => assert.fail('no verification wait'), publish: async () => assert.fail('no publication') });
  assert.equal(result.skipped, true);
  assert.equal(result.pinnedSource, pinnedSource);
  const diff = calls.find(call => call[1] === 'diff');
  assert.deepEqual(diff.slice(0, 6), ['git', 'diff', '--name-only', pinnedSource, sha, '--']);
  assert.ok(diff.includes('services/appview/internal') && diff.includes('services/appview/cmd/container'));
});

test('changed image inputs on a Development push publish, stage, then pin without alias handover', async () => {
  const steps = [];
  for (const readArtifact of [pinned, () => null]) {
    steps.length = 0;
    const { execute } = gitFixture();
    const result = await pilotWorkflow({ environment: push, execute, readArtifact,
      wait: async (context, bounds) => { assert.equal(context.kind, 'push'); assert.equal(bounds, undefined); steps.push('verify'); },
      publish: async () => { steps.push('publish'); return receipt; },
      mirror: accepted => { assert.equal(accepted, receipt); steps.push('mirror'); return { ...accepted, vcrRuntimeVerified: true }; },
      stage: async accepted => { assert.equal(accepted.vcrRuntimeVerified, true); steps.push('stage'); return { ...accepted, surfacesHealthy: true, aliasesActivated: false }; },
      pin: (staged, options) => { assert.equal(staged.surfacesHealthy, true); assert.equal(options.environment, push); steps.push('pin'); return { pinCommit: 'e'.repeat(40) }; },
    });
    assert.deepEqual(steps, ['verify', 'publish', 'mirror', 'stage', 'pin']);
    assert.equal(result.pin, 'e'.repeat(40));
    assert.equal(result.aliasesActivated, false);
    assert.equal(result.rollout, 'pending-pin-review');
  }
});

test('a manual run publishes only unless staging is requested, and staging failures never pin', async () => {
  const { execute } = gitFixture();
  const published = await pilotWorkflow({ environment, execute, readArtifact: () => null,
    wait: async (_context, bounds) => assert.deepEqual(bounds, { attempts: 1, intervalMS: 0 }), publish: async () => receipt,
    mirror: () => assert.fail('no staging'), pin: () => assert.fail('no pin') });
  assert.equal(published.rollout, 'published-without-staging');
  assert.equal(published.staging.platformImportVerified, false);
  const checkpoints = [];
  await assert.rejects(pilotWorkflow({ environment: { ...environment, TANGLED_INPUT_STAGE_CONTAINER: 'true' }, execute, readArtifact: () => null,
    wait: async () => {}, publish: async () => receipt,
    mirror: accepted => ({ ...accepted, vcrRuntimeVerified: true }), stage: async () => { throw new Error('platform failure'); },
    pin: () => assert.fail('A failed staging run must not pin.'),
    record: (step, value) => checkpoints.push({ step, image: value.image }),
  }), /platform failure/);
  assert.deepEqual(checkpoints.map(value => value.step), ['atcr-accepted', 'vcr-staged']);
  assert.ok(checkpoints.every(value => value.image === receipt.image));
  await assert.rejects(pilotWorkflow({ environment: { ...environment, TANGLED_INPUT_STAGE_CONTAINER: 'yes' }, execute, readArtifact: () => null }), /STAGE_CONTAINER/);
});

test('GitHub pilot requires verified dev provenance and rejects a fork before publishing', async () => {
  const actions = {
    ...environment, GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'CountableNewt/the-social-wire',
    GITHUB_REF_NAME: 'dev', GITHUB_REF: 'refs/heads/dev', GITHUB_SHA: sha,
    GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_RUN_ID: '123', TANGLED_INPUT_VERIFICATION_PIPELINE_ID: '122',
  };
  const { execute } = gitFixture();
  const opts = { environment: actions, execute, readArtifact: () => null, wait: async context => {
    assert.equal(context.verificationPipeline, '122');
    throw new Error('CI required');
  }};
  await assert.rejects(pilotWorkflow(opts), /CI required/);
  await assert.rejects(pilotWorkflow({ ...opts, environment: { ...actions, GITHUB_REPOSITORY: 'fork/the-social-wire' } }), /protected Actions/);
});
