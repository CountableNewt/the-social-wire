import assert from 'node:assert/strict';
import test from 'node:test';
import { pilotInput, imageIdentity, verifyStagingWrapper } from './prepare-atcr-vercel-pilot.mjs';

const sha = 'a'.repeat(40), digest = `sha256:${'b'.repeat(64)}`;
const receipt = { version: 1, service: 'integrations', environment: 'development', repository: 'did:plc:akmh2xiv3o33rhjl6v3iyn6n', pipeline: 'pipeline-1', commit: sha, tree: 'c'.repeat(40), imageID: digest, digest, image: `atcr.io/samclemente.me/social-wire-integrations@${digest}`, deployment: 'not-deployed' };
const context = { branch: 'dev', target: 'preview', appEnv: 'dev', sha };
const config = { regions: ['sfo1'], env: { RUNTIME_MODE: 'serverless', DATABASE_BACKEND: 'turso', JOBS_RUNNER_MODE: 'external' }, services: { web: { framework: 'nextjs' }, reader: { framework: 'go' }, integrations: { root: 'services/appview', framework: 'go', entrypoint: 'cmd/integrations/main.go', buildCommand: 'native build', functions: { 'cmd/integrations/main.go': { maxDuration: 300, regions: ['sfo1'] } } } }, rewrites: [{ source: '/v1/semble/(.*)', destination: { service: 'integrations' } }], schedules: { maintenance: { schedule: '0 * * * *' } } };

test('changes only pilot packaging and retains routes, runtime policy, native services and schedules', () => {
  const before = structuredClone(config);
  const { config: result, dockerfile } = pilotInput(config, receipt, context);
  assert.equal(dockerfile, `FROM ${receipt.image}\n`);
  assert.equal(result.services.integrations.entrypoint, 'Dockerfile.integrations.accepted');
  assert.equal(result.services.integrations.buildCommand, undefined);
  assert.deepEqual(result.services.integrations.functions['Dockerfile.integrations.accepted'], config.services.integrations.functions['cmd/integrations/main.go']);
  const restored = structuredClone(result); restored.services.integrations = before.services.integrations;
  assert.deepEqual(restored, before); assert.deepEqual(config, before);
});

test('rejects Production, tag references, mismatched commits/digests and unaccepted receipts', () => {
  for (const patch of [{ branch: 'main' }, { target: 'production' }, { appEnv: 'prod' }, { sha: 'd'.repeat(40) }]) assert.throws(() => pilotInput(config, receipt, { ...context, ...patch }));
  for (const patch of [{ image: 'atcr.io/samclemente.me/social-wire-integrations:latest' }, { digest: `sha256:${'d'.repeat(64)}` }, { repository: 'fork' }, { deployment: 'ready' }, { imageID: '' }, { pipeline: '' }]) assert.throws(() => pilotInput(config, { ...receipt, ...patch }, context));
  const changed = structuredClone(config); changed.env.RUNTIME_MODE = 'server';
  assert.throws(() => pilotInput(changed, receipt, context));
});

const image = { Id: digest, Os: 'linux', Architecture: 'amd64', Config: { Entrypoint: ['/integrations'], User: '65532:65532' }, RootFS: { Type: 'layers', Layers: [digest] } };
test('wrapper verification checks the complete runtime config and filesystem layers', () => {
  const calls = [];
  const execute = args => { calls.push(args); return args[0] === 'image' && args[1] === 'inspect' ? JSON.stringify([image]) : ''; };
  const result = verifyStagingWrapper(receipt, `FROM ${receipt.image}\n`, { execute });
  assert.equal(result.applicationRebuilt, false); assert.equal(result.platformImportVerified, false);
  assert.equal(calls.at(-1)[1], 'rm');
  let inspections = 0;
  assert.throws(() => verifyStagingWrapper(receipt, `FROM ${receipt.image}\n`, { execute: args => args[1] === 'inspect' ? JSON.stringify([{ ...image, Config: { ...image.Config, User: inspections++ ? '0' : '65532:65532' } }]) : '' }), /changed/);
  assert.throws(() => verifyStagingWrapper(receipt, `FROM ${receipt.image}\nRUN echo changed\n`, { execute }));
  assert.throws(() => imageIdentity(JSON.stringify([{ ...image, Architecture: 'arm64' }])));
});
