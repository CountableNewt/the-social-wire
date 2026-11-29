import assert from 'node:assert/strict';
import test from 'node:test';
import { pilotWorkflow } from './atcr-pilot-workflow.mjs';
const sha = 'a'.repeat(40), repo = 'did:plc:akmh2xiv3o33rhjl6v3iyn6n';
const environment = { PATH: '/bin', TANGLED_PIPELINE_KIND: 'manual', TANGLED_REF_NAME: 'dev', TANGLED_REF: 'refs/heads/dev', TANGLED_SHA: sha, TANGLED_REPO_REPO_DID: repo, TANGLED_PIPELINE_ID: 'pilot', TANGLED_INPUT_VERIFICATION_PIPELINE_ID: 'verify', TANGLED_SPINDLE_URL: 'https://spindle.tangled.network', TANGLED_VERCEL_TOPOLOGY: 'consolidated', ATCR_PUBLISH_HANDLE: 'samclemente.me', ATCR_APP_PASSWORD: 'secret' };

test('required exact-commit checks and current remote tip gate publication', async () => {
  let published = false;
  const execute = (tool, args, { env }) => { assert.equal(env.ATCR_APP_PASSWORD, undefined); return args[0] === 'remote' ? 'git@tangled.org:samclemente.me/the-social-wire' : `${sha}\trefs/heads/dev`; };
  await assert.rejects(pilotWorkflow({ environment, execute, wait: async () => { throw new Error('verification incomplete'); }, publish: async () => { published = true; } }), /incomplete/);
  assert.equal(published, false);
  await assert.rejects(pilotWorkflow({ environment, execute: (tool, args) => args[0] === 'remote'
    ? `https://knot1.tangled.sh/${repo}` : `${sha}\trefs/heads/dev`,
    wait: async () => { throw new Error('verified hosted origin'); } }), /verified hosted origin/);
  await assert.rejects(pilotWorkflow({ environment, execute: () => 'fork', publish: async () => { published = true; } }), /canonical/);
  assert.equal(published, false);
  await assert.rejects(pilotWorkflow({ environment: { ...environment, TANGLED_REF_NAME: 'main' } }), /Development/);
});

test('publication gates optional VCR staging without anonymous ATCR pulls or alias handover', async () => {
  const calls = [];
  const digest = `sha256:${'b'.repeat(64)}`;
  const receipt = { version: 1, service: 'integrations', environment: 'development', repository: repo, pipeline: 'pilot', commit: sha, tree: 'c'.repeat(40), digest, imageID: digest, image: `atcr.io/samclemente.me/social-wire-integrations@${digest}`, deployment: 'not-deployed' };
  const execute = (tool, args, { env }) => {
    assert.equal(env.ATCR_APP_PASSWORD, undefined); calls.push(tool);
    assert.equal(tool, 'git');
    return args[0] === 'remote' ? 'git@tangled.org:samclemente.me/the-social-wire' : `${sha}\trefs/heads/dev`;
  };
  const result = await pilotWorkflow({ environment, execute, wait: async context => { assert.equal(context.sha, sha); calls.push('verify'); }, publish: async () => { calls.push('publish'); return receipt; } });
  assert.ok(calls.indexOf('verify') < calls.indexOf('publish'));
  assert.ok(!calls.includes('docker') && !calls.includes('bun'));
  assert.equal(result.rollout, 'held-pending-platform-import-proof');
  assert.equal(result.staging.platformImportVerified, false);
  const staged = await pilotWorkflow({ environment: { ...environment, TANGLED_INPUT_STAGE_CONTAINER: 'true' }, execute,
    wait: async () => {}, publish: async () => receipt,
    mirror: accepted => { assert.equal(accepted, receipt); calls.push('mirror'); return { ...accepted, vcrRuntimeVerified: true }; },
    stage: async accepted => { assert.equal(accepted.vcrRuntimeVerified, true); calls.push('stage'); return { ...accepted, aliasesActivated: false, rollout: 'staged-pending-service-acceptance' }; },
  });
  assert.ok(calls.indexOf('mirror') < calls.indexOf('stage'));
  assert.equal(staged.aliasesActivated, false);
  assert.equal(staged.rollout, 'staged-pending-service-acceptance');
  const checkpoints = [];
  await assert.rejects(pilotWorkflow({ environment: { ...environment, TANGLED_INPUT_STAGE_CONTAINER: 'true' }, execute,
    wait: async () => {}, publish: async () => receipt,
    mirror: accepted => ({ ...accepted, vcrRuntimeVerified: true }), stage: async () => { throw new Error('platform failure'); },
    record: (step, value) => checkpoints.push({ step, image: value.image }),
  }), /platform failure/);
  assert.deepEqual(checkpoints.map(value => value.step), ['atcr-accepted', 'vcr-staged']);
  assert.ok(checkpoints.every(value => value.image === receipt.image));
});
