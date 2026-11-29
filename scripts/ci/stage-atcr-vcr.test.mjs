import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { stageRegistry, registryCommand } from './stage-atcr-vcr.mjs';
const commit = 'a'.repeat(40), imageID = `sha256:${'b'.repeat(64)}`;
const manifest = JSON.stringify({ schemaVersion: 2, config: { digest: `sha256:${'c'.repeat(64)}` }, layers: [] });
const digest = `sha256:${createHash('sha256').update(manifest).digest('hex')}`;
const receipt = { version: 1, environment: 'development', service: 'integrations', repository: 'did:plc:akmh2xiv3o33rhjl6v3iyn6n', commit, image: `atcr.io/samclemente.me/social-wire-integrations@${digest}`, digest, imageID, deployment: 'not-deployed' };
const environment = { PATH: '/bin', TANGLED_SHA: commit, TANGLED_PIPELINE_KIND: 'manual', TANGLED_REF_NAME: 'dev', TANGLED_REF: 'refs/heads/dev', VERCEL_ORG_ID: 'team_bkhdFggoSZpUiLHe0aLuShOR', VERCEL_WEB_PROJECT_ID: 'prj_LvFeZ9T0TFKITd8TmARy0a0sj8nV', VERCEL_WEB_TOKEN: 'private-token', ATCR_APP_PASSWORD: 'private-password' };
const image = { Id: imageID, Config: { User: '65532:65532' }, RootFS: { Layers: ['layer'] }, Os: 'linux', Architecture: 'amd64' };

test('command diagnostics identify failure without exposing captured secrets', () => {
  assert.throws(() => registryCommand(process.execPath, ['-e', "console.error('private-secret HTTP 403 Forbidden'); process.exit(23)"], { environment: {} }),
    error => error.message.includes('exit 23') && error.message.includes('category authorization') && !error.message.includes('private-secret'));
});
function fixture() {
  const calls = [];
  const execute = (tool, args, options) => {
    calls.push({ tool, args, options });
    if (args[0] === 'api') return JSON.stringify(args[1].includes('/teams/') ? { id: environment.VERCEL_ORG_ID, slug: 'stygian' } : { id: environment.VERCEL_WEB_PROJECT_ID, accountId: environment.VERCEL_ORG_ID, name: 'the-social-wire-web' });
    if (args[0] === 'vcr' && args[1] === 'ls') return '{"repositories":[]}';
    if (args[0] === 'image' && args[1] === 'inspect') return JSON.stringify([image]);
    if (args.includes('--raw')) return manifest;
    if (args.includes('{{json .Manifest}}')) return JSON.stringify({ digest });
    return '';
  };
  return { calls, execute };
}

test('copies accepted artifact without build and verifies immutable VCR contents with isolated auth', () => {
  const { calls, execute } = fixture();
  const result = stageRegistry(receipt, { environment, execute });
  assert.equal(result.vcrImage, `vcr.vercel.com/stygian/the-social-wire-web/social-wire-integrations@${digest}`);
  assert.equal(result.applicationRebuilt, false); assert.equal(result.vcrRuntimeVerified, true);
  assert.equal(result.platformImportVerified, false);
  assert.equal(calls.some(call => call.args.includes('build')), false);
  for (const call of calls) {
    assert.equal(call.options.environment.ATCR_APP_PASSWORD, undefined);
    assert.equal(JSON.stringify(call.args).includes('private-'), false);
    if (call.tool === 'docker') assert.equal(call.options.environment.VERCEL_TOKEN, undefined);
  }
});

test('rejects Production, wrong commits or project IDs before any registry operation', () => {
  for (const patch of [{ TANGLED_REF_NAME: 'main' }, { TANGLED_SHA: 'f'.repeat(40) }, { VERCEL_WEB_PROJECT_ID: 'prj_other' }]) assert.throws(() => stageRegistry(receipt, { environment: { ...environment, ...patch }, execute: () => assert.fail('no command') }));
});

test('rejects changed runtime contents or malformed manifest before accepting a staging receipt', () => {
  const { execute } = fixture();
  assert.throws(() => stageRegistry(receipt, { environment, execute: (tool, args, options) => args[0] === 'image' && args[1] === 'inspect' && args.at(-1).startsWith('vcr.') ? JSON.stringify([{ ...image, Config: { User: '0' } }]) : execute(tool, args, options) }), /changed/);
  assert.throws(() => stageRegistry(receipt, { environment, execute: (tool, args, options) => args.includes('--raw') ? `${manifest}\n` : execute(tool, args, options) }), /digest/);
});
