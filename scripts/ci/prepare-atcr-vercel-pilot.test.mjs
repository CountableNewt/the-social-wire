import assert from 'node:assert/strict';
import test from 'node:test';
import { assertSurfaceIdentity, imageIdentity, verifyStagingWrapper } from './prepare-atcr-vercel-pilot.mjs';

const sha = 'a'.repeat(40), digest = `sha256:${'b'.repeat(64)}`;
const receipt = { version: 2, service: 'appview', environment: 'development', repository: 'did:plc:akmh2xiv3o33rhjl6v3iyn6n', pipeline: 'pipeline-1', commit: sha, tree: 'c'.repeat(40), imageID: digest, digest, image: `atcr.io/samclemente.me/social-wire-appview@${digest}`, deployment: 'not-deployed' };
const image = { Id: digest, Os: 'linux', Architecture: 'amd64', Config: { Entrypoint: ['/appview'], User: '65532:65532', Env: ['PORT=8081'] }, RootFS: { Type: 'layers', Layers: [digest] } };
const wrapped = surface => ({ ...image, Id: `sha256:${'d'.repeat(64)}`, Config: { ...image.Config, Env: [...image.Config.Env, `APPVIEW_SURFACE=${surface}`] } });
const identity = value => imageIdentity(JSON.stringify([value]));

test('a surface wrapper may only append its own surface selection', () => {
  assertSurfaceIdentity(identity(image), identity(wrapped('reader')), 'reader');
  assert.throws(() => assertSurfaceIdentity(identity(image), identity(wrapped('reader')), 'analytics'), /analytics wrapper/);
  assert.throws(() => assertSurfaceIdentity(identity(image), identity(image), 'reader'), /reader wrapper/);
  assert.throws(() => assertSurfaceIdentity(identity(image), identity({ ...wrapped('reader'), Config: { ...wrapped('reader').Config, User: '0' } }), 'reader'));
  assert.throws(() => assertSurfaceIdentity(identity(image), identity({ ...wrapped('reader'), RootFS: { Type: 'layers', Layers: [digest, digest] } }), 'reader'));
  assert.throws(() => assertSurfaceIdentity(identity(image), identity({ ...wrapped('reader'), Config: { ...image.Config, Env: ['APPVIEW_SURFACE=reader', 'PORT=8081'] } }), 'reader'));
  assert.throws(() => assertSurfaceIdentity(identity(wrapped('reader')), identity(wrapped('reader')), 'reader'), /must not choose a surface/);
  assert.throws(() => assertSurfaceIdentity(identity(image), identity(wrapped('all')), 'all'), /Unknown/);
  assert.throws(() => imageIdentity(JSON.stringify([{ ...image, Architecture: 'arm64' }])));
});

test('local wrapper verification builds offline from the digest and checks the surface identity', () => {
  const calls = [];
  const execute = args => {
    calls.push(args);
    if (args[0] === 'image' && args[1] === 'inspect') return JSON.stringify([args[2] === receipt.image ? image : wrapped('scheduling')]);
    return '';
  };
  const result = verifyStagingWrapper(receipt, 'scheduling', { execute });
  assert.equal(result.applicationRebuilt, false); assert.equal(result.platformImportVerified, false);
  assert.ok(calls[0].includes('--network') && calls[0].includes('none'));
  assert.equal(calls.at(-1)[1], 'rm');
  assert.throws(() => verifyStagingWrapper(receipt, 'reader', { execute }), /reader wrapper/);
  assert.throws(() => verifyStagingWrapper({ ...receipt, image: 'atcr.io/samclemente.me/social-wire-appview:latest' }, 'reader', { execute }), /digest-pinned/);
});
