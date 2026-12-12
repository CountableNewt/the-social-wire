import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { stageRegistry, registryCommand, verifyPlatformImport } from './stage-atcr-vcr.mjs';
import { containerSurfaces } from './container-artifact.mjs';
const commit = 'a'.repeat(40), imageID = `sha256:${'b'.repeat(64)}`;
const manifest = JSON.stringify({ schemaVersion: 2, config: { digest: `sha256:${'c'.repeat(64)}` }, layers: [] });
const digest = `sha256:${createHash('sha256').update(manifest).digest('hex')}`;
const receipt = { version: 2, environment: 'development', service: 'appview', repository: 'did:plc:k5ntnrs3u7ttf2zzdod4bdln', commit, image: `atcr.io/samclemente.me/social-wire-appview@${digest}`, digest, imageID, deployment: 'not-deployed' };
const environment = { PATH: '/bin', TANGLED_SHA: commit, TANGLED_PIPELINE_KIND: 'manual', TANGLED_REF_NAME: 'dev', TANGLED_REF: 'refs/heads/dev', VERCEL_ORG_ID: 'team_bkhdFggoSZpUiLHe0aLuShOR', VERCEL_WEB_PROJECT_ID: 'prj_LvFeZ9T0TFKITd8TmARy0a0sj8nV', VERCEL_WEB_TOKEN: 'private-token', ATCR_APP_PASSWORD: 'private-password' };
const image = { Id: imageID, Config: { User: '65532:65532', Env: ['PORT=8081'] }, RootFS: { Layers: ['layer'] }, Os: 'linux', Architecture: 'amd64' };
const mintedToken = 'minted-private-project-token';

test('command diagnostics identify failure without exposing captured secrets', () => {
  assert.throws(() => registryCommand(process.execPath, ['-e', "console.error('private-secret HTTP 403 Forbidden'); process.exit(23)"], { environment: {} }),
    error => error.message.includes('exit 23') && error.message.includes('category authorization') && !error.message.includes('private-secret'));
});
test('standard CLI authorization and authentication errors receive safe categories', () => {
  for (const [message, category] of [
    ['You are not authorized', 'authorization'], ['You do not have permission', 'authorization'],
    ['The token is not valid', 'authentication'], ['No existing credentials found', 'authentication'],
  ]) {
    assert.throws(() => registryCommand(process.execPath, ['-e', `console.error(${JSON.stringify(`private-secret ${message}`)}); process.exit(1)`], { environment: {} }),
      error => error.message.includes(`category ${category}`) && !error.message.includes(message) && !error.message.includes('private-secret'));
  }
});
test('command supplies private registry authentication through stdin while capturing output', () => {
  const length = registryCommand(process.execPath, ['-e', "process.stdout.write(String(require('node:fs').readFileSync(0).length))"], { environment: {}, input: mintedToken });
  assert.equal(length, String(mintedToken.length));
});
function fixture() {
  const calls = [];
  const execute = (tool, args, options) => {
    calls.push({ tool, args, options });
    if (args[0] === 'api') {
      assert.ok(!args[1].includes('/teams/'), 'Project-scoped credentials must not require team reads');
      if (args[1].includes('/vcr/repository')) return args.includes('POST') ? JSON.stringify({ repository: { name: 'social-wire-appview' } }) : '{"repositories":[]}';
      if (args[1].includes('/token')) return JSON.stringify({ token: mintedToken });
      return JSON.stringify({ id: environment.VERCEL_WEB_PROJECT_ID, accountId: environment.VERCEL_ORG_ID, name: 'the-social-wire-web' });
    }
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
  assert.equal(result.vcrImage, `vcr.vercel.com/sam-clemente-s-team/the-social-wire-web/social-wire-appview@${digest}`);
  assert.equal(result.applicationRebuilt, false); assert.equal(result.vcrRuntimeVerified, true);
  assert.equal(result.platformImportVerified, false);
  assert.equal(calls.some(call => call.args.includes('build')), false);
  for (const call of calls) {
    assert.equal(call.options.environment.ATCR_APP_PASSWORD, undefined);
    assert.equal(JSON.stringify(call.args).includes('private-'), false);
    assert.equal(JSON.stringify(call.options.environment).includes(mintedToken), false);
    if (call.tool === 'docker') assert.equal(call.options.environment.VERCEL_TOKEN, undefined);
  }
  assert.equal(JSON.stringify(result).includes(mintedToken), false);
  const create = calls.find(call => call.args[0] === 'api' && call.args[1].includes('/vcr/repository') && call.args.includes('POST'));
  assert.ok(create.args.includes(`projectId=${environment.VERCEL_WEB_PROJECT_ID}`));
  assert.ok(create.args.includes('name=social-wire-appview'));
  const login = calls.find(call => call.tool === 'docker' && call.args[0] === 'login');
  assert.deepEqual(login.args, ['login', 'vcr.vercel.com', '--username', 'oidc', '--password-stdin']);
  assert.equal(login.options.input, mintedToken);
  assert.ok(login.options.environment.DOCKER_CONFIG.includes('social-wire-vcr-'));
  assert.ok(calls.some(call => call.args[0] === 'api' && call.args[1] === `/projects/${environment.VERCEL_WEB_PROJECT_ID}/token?teamId=${environment.VERCEL_ORG_ID}` && call.args.includes('source=vercel-cli')));
  assert.ok(!calls.some(call => call.args[0] === 'vcr'));
});

test('project identity, incomplete listing or invalid minted authentication prevents registry writes', () => {
  for (const response of [
    { match: '/v9/projects/', value: { id: environment.VERCEL_WEB_PROJECT_ID, accountId: environment.VERCEL_ORG_ID, name: 'another-project' } },
    { match: '/vcr/repository', value: { repositories: [], nextCursor: 'more' } },
    { match: '/token', value: { token: '' } },
    { match: '/token', value: { token: 'private-token\n' } },
  ]) {
    const { calls, execute } = fixture();
    assert.throws(() => stageRegistry(receipt, { environment, execute: (tool, args, options) => args[0] === 'api' && args[1].includes(response.match) ? JSON.stringify(response.value) : execute(tool, args, options) }));
    assert.ok(!calls.some(call => call.tool === 'docker' && ['login', 'push'].includes(call.args[0])));
  }
});

test('existing scoped repositories skip creation and retain project-only registry authentication', () => {
  const { calls, execute } = fixture();
  stageRegistry(receipt, { environment, execute: (tool, args, options) => {
    if (args[0] === 'api' && args[1].includes('/vcr/repository') && args.includes('GET')) return JSON.stringify({ repositories: [{ name: 'social-wire-appview' }] });
    return execute(tool, args, options);
  } });
  assert.ok(!calls.some(call => call.args[0] === 'api' && call.args[1].includes('/vcr/repository') && call.args.includes('POST')));
});

test('rejects Production, wrong commits or project IDs before any registry operation', () => {
  for (const patch of [{ TANGLED_REF_NAME: 'main' }, { TANGLED_PIPELINE_KIND: 'pull_request' }, { TANGLED_SHA: 'f'.repeat(40) }, { VERCEL_WEB_PROJECT_ID: 'prj_other' }]) assert.throws(() => stageRegistry(receipt, { environment: { ...environment, ...patch }, execute: () => assert.fail('no command') }));
});

test('protected Development pushes stage the same receipt as manual runs', () => {
  const { execute } = fixture();
  assert.equal(stageRegistry(receipt, { environment: { ...environment, TANGLED_PIPELINE_KIND: 'push' }, execute }).service, 'appview');
});

test('registry selection uses the AppView repository and rejects retired single-service receipts', () => {
  const { execute } = fixture();
  assert.equal(stageRegistry(receipt, { environment, execute }).service, 'appview');
  assert.throws(() => stageRegistry({ ...receipt, version: 1, service: 'integrations' }, { environment, execute: () => assert.fail('no command') }), /ATCR receipt/);
  assert.throws(() => stageRegistry({ ...receipt, image: receipt.image.replace('/social-wire-appview@', '/social-wire-integrations@') }, {
    environment, execute: () => assert.fail('Retired image names cannot select a new publication.'),
  }), /ATCR receipt/);
});

test('rejects changed runtime contents or malformed manifest before accepting a staging receipt', () => {
  const { execute } = fixture();
  assert.throws(() => stageRegistry(receipt, { environment, execute: (tool, args, options) => args[0] === 'image' && args[1] === 'inspect' && args.at(-1).startsWith('vcr.') ? JSON.stringify([{ ...image, Config: { User: '0' } }]) : execute(tool, args, options) }), /changed/);
  assert.throws(() => stageRegistry(receipt, { environment, execute: (tool, args, options) => args.includes('--raw') ? `${manifest}\n` : execute(tool, args, options) }), /digest/);
});

const platform = Object.fromEntries(containerSurfaces.map((surface, index) => {
  const raw = JSON.stringify({ schemaVersion: 2, config: { digest: `sha256:${String(index).repeat(64)}` }, layers: [] });
  const value = `sha256:${createHash('sha256').update(raw).digest('hex')}`;
  return [surface, { raw, digest: value, image: `vcr.vercel.com/sam-clemente-s-team/the-social-wire-web/${surface}@${value}` }];
}));
const platformImages = Object.fromEntries(containerSurfaces.map(surface => [surface, platform[surface].image]));
const surfaceFor = reference => containerSurfaces.find(surface => platform[surface].image === reference);
const wrapped = surface => ({ ...image, Config: { ...image.Config, Env: [...image.Config.Env, `APPVIEW_SURFACE=${surface}`] } });
const mirrored = { ...receipt, tree: 'e'.repeat(40), vcrImage: `vcr.vercel.com/sam-clemente-s-team/the-social-wire-web/social-wire-appview@${digest}`, vcrDigest: digest, vcrRuntimeVerified: true };
function importFixture(override = () => undefined) {
  const base = fixture();
  return { calls: base.calls, execute: (tool, args, options) => {
    const replaced = override(tool, args, options);
    if (replaced !== undefined) { base.calls.push({ tool, args, options }); return replaced; }
    const surface = surfaceFor(args.at(-1));
    if (surface && args.includes('--raw')) { base.calls.push({ tool, args, options }); return platform[surface].raw; }
    if (surface && args.includes('{{json .Manifest}}')) { base.calls.push({ tool, args, options }); return JSON.stringify({ digest: platform[surface].digest }); }
    if (surface && args[0] === 'image' && args[1] === 'inspect') { base.calls.push({ tool, args, options }); return JSON.stringify([wrapped(surface)]); }
    return base.execute(tool, args, options);
  } };
}

test('platform import verifies every surface manifest and fresh-pulled wrapper identity', () => {
  const { calls, execute } = importFixture();
  const proof = verifyPlatformImport(mirrored, platformImages, { environment, execute });
  assert.deepEqual(proof, { platformImages, platformImportVerified: true, applicationRebuilt: false });
  assert.deepEqual(calls.filter(call => call.tool === 'docker' && call.args[0] === 'pull').map(call => call.args.at(-1)), [mirrored.vcrImage, ...Object.values(platformImages)]);
  assert.ok(!calls.some(call => call.tool === 'docker' && ['build', 'push'].includes(call.args[0])));
  for (const call of calls) {
    assert.equal(JSON.stringify(call.args).includes(mintedToken), false);
    assert.equal(JSON.stringify(call.options.environment).includes(mintedToken), false);
    if (call.tool === 'docker') assert.equal(call.options.environment.VERCEL_TOKEN, undefined);
  }
});

test('platform import rejects a swapped surface, changed contents or a manifest that differs from its pinned reference', () => {
  const inspect = (reference, value) => (tool, args) => args[0] === 'image' && args[1] === 'inspect' && args.at(-1) === reference ? JSON.stringify([value]) : undefined;
  for (const value of [wrapped('analytics'), image, { ...wrapped('appview'), Config: { ...wrapped('appview').Config, User: '0' } }, { ...wrapped('appview'), RootFS: { Layers: ['another-layer'] } }]) {
    assert.throws(() => verifyPlatformImport(mirrored, platformImages, { environment, execute: importFixture(inspect(platformImages.appview, value)).execute }), /appview wrapper/);
  }
  const { execute } = importFixture((tool, args) => args.includes('--raw') && args.at(-1) === platformImages.appview ? `${platform.appview.raw}\n` : undefined);
  assert.throws(() => verifyPlatformImport(mirrored, platformImages, { environment, execute }), /manifest digest/);
});

test('platform import requires exactly one platform image per surface', () => {
  const never = () => assert.fail('no registry request');
  const { appview: _appview, ...missing } = platformImages;
  for (const images of [missing, { ...platformImages, extra: platformImages.appview }, { ...platformImages, appview: platformImages.appview.replace('/appview@', '/analytics@') }, { ...platformImages, appview: 'mutable:latest' }]) {
    assert.throws(() => verifyPlatformImport(mirrored, images, { environment, execute: never }), /artifact references/);
  }
  assert.throws(() => verifyPlatformImport({ ...mirrored, version: 1, service: 'integrations' }, platformImages, { environment, execute: never }), /artifact references/);
});

test('platform import permits Production only with the separately proven unchanged image source', () => {
  const production = { ...environment, TANGLED_REF_NAME: 'main', TANGLED_REF: 'refs/heads/main', TANGLED_SHA: 'f'.repeat(40) };
  assert.throws(() => verifyPlatformImport(mirrored, platformImages, { environment: production, execute: () => assert.fail('no registry request') }), /protected release source/);
  const releaseSource = { sourceCommit: commit, sourceTree: mirrored.tree, releaseCommit: production.TANGLED_SHA };
  assert.equal(verifyPlatformImport(mirrored, platformImages, { environment: production, releaseSource, execute: importFixture().execute }).platformImportVerified, true);
});

test('canonical protected pushes verify the platform import against the exact release source', () => {
  for (const branch of ['dev', 'main']) {
    const push = { ...environment, TANGLED_PIPELINE_KIND: 'push', TANGLED_REF_NAME: branch, TANGLED_REF: `refs/heads/${branch}`,
      TANGLED_REPO_REPO_DID: receipt.repository, TANGLED_SHA: 'f'.repeat(40) };
    const releaseSource = { sourceCommit: commit, sourceTree: mirrored.tree, releaseCommit: push.TANGLED_SHA };
    const verify = (env, source) => verifyPlatformImport(mirrored, platformImages, { environment: env, releaseSource: source,
      execute: importFixture().execute });
    assert.equal(verify(push, releaseSource).platformImportVerified, true);
    for (const source of [undefined, { ...releaseSource, releaseCommit: 'd'.repeat(40) }, { ...releaseSource, sourceTree: 'd'.repeat(40) }]) {
      assert.throws(() => verify(push, source), /protected release source/);
    }
    for (const override of [{ TANGLED_PIPELINE_KIND: 'pull_request' }, { TANGLED_REF: 'refs/tags/main' },
      { TANGLED_PIPELINE_SOURCE: 'did:plc:other' }, { TANGLED_REPO_REPO_DID: 'did:plc:other' }]) {
      assert.throws(() => verify({ ...push, ...override }, releaseSource), /protected release source/);
    }
  }
  const pilotPush = { ...environment, TANGLED_PIPELINE_KIND: 'push', TANGLED_REPO_REPO_DID: receipt.repository };
  assert.equal(verifyPlatformImport(mirrored, platformImages, { environment: pilotPush, execute: importFixture().execute }).platformImportVerified, true);
});

function indexFixture({ entries, childRaw = platform.appview.raw } = {}) {
  const runtime = { mediaType: 'application/vnd.oci.image.manifest.v1+json', digest: platform.appview.digest, platform: { os: 'linux', architecture: 'amd64' } };
  const index = JSON.stringify({ schemaVersion: 2, mediaType: 'application/vnd.oci.image.index.v1+json', manifests: entries ?? [runtime,
    { mediaType: 'application/vnd.oci.image.manifest.v1+json', digest: `sha256:${'f'.repeat(64)}`, platform: { os: 'unknown', architecture: 'unknown' } }] });
  const indexDigest = `sha256:${createHash('sha256').update(index).digest('hex')}`;
  const indexedImage = platform.appview.image.replace(platform.appview.digest, indexDigest);
  const fixture = importFixture((tool, args) => {
    if (args.at(-1) === indexedImage && args.includes('--raw')) return index;
    if (args.at(-1) === indexedImage && args.includes('{{json .Manifest}}')) return JSON.stringify({ digest: indexDigest });
    if (args.at(-1) === indexedImage && args[0] === 'image') return JSON.stringify([wrapped('appview')]);
    if (args.at(-1) === platform.appview.image && args.includes('--raw')) return childRaw;
    return undefined;
  });
  return { indexedImage, images: { ...platformImages, appview: indexedImage }, calls: fixture.calls, runtime, execute: fixture.execute };
}

test('platform import verifies OCI index root and exactly one same-repository amd64 child before acceptance', () => {
  const fixture = indexFixture();
  const proof = verifyPlatformImport(mirrored, fixture.images, { environment, execute: fixture.execute });
  assert.equal(proof.platformImages.appview, fixture.indexedImage);
  assert.equal(proof.platformImportVerified, true);
  assert.ok(fixture.calls.some(call => call.args.includes('--raw') && call.args.at(-1) === platform.appview.image));
});

test('platform import rejects ambiguous, missing, excessive or invalid index platform descriptors and bad child bytes', () => {
  const { runtime } = indexFixture();
  for (const entries of [[runtime, runtime], [{ ...runtime, platform: { os: 'linux', architecture: 'arm64' } }],
    [{ ...runtime, digest: 'mutable:latest' }], Array.from({ length: 11 }, () => runtime)]) {
    const fixture = indexFixture({ entries });
    assert.throws(() => verifyPlatformImport(mirrored, fixture.images, { environment, execute: fixture.execute }), /image index/);
  }
  const fixture = indexFixture({ childRaw: `${platform.appview.raw}\n` });
  assert.throws(() => verifyPlatformImport(mirrored, fixture.images, { environment, execute: fixture.execute }), /child manifest digest/);
});
