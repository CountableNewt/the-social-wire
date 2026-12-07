import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { prebuiltPilotConfiguration, verifyContainerBuildOutput, stagePilot } from './stage-atcr-vercel-pilot.mjs';

const sha = 'a'.repeat(40), tree = 'b'.repeat(40), digest = `sha256:${'c'.repeat(64)}`;
const team = 'team_bkhdFggoSZpUiLHe0aLuShOR', project = 'prj_LvFeZ9T0TFKITd8TmARy0a0sj8nV';
const repo = 'did:plc:akmh2xiv3o33rhjl6v3iyn6n';
const receipt = { version: 1, service: 'integrations', environment: 'development', repository: repo, pipeline: 'pilot', commit: sha, tree, digest, imageID: digest, image: `atcr.io/samclemente.me/social-wire-appview@${digest}`, deployment: 'not-deployed', vcrImage: `vcr.vercel.com/sam-clemente-s-team/the-social-wire-web/social-wire-appview@${digest}`, vcrDigest: digest, vcrRepository: 'social-wire-appview', vcrRuntimeVerified: true };
const context = { branch: 'dev', target: 'preview', appEnv: 'dev', sha };
const native = { regions: ['sfo1'], env: { RUNTIME_MODE: 'serverless', DATABASE_BACKEND: 'turso', JOBS_RUNNER_MODE: 'external' }, services: { web: { framework: 'nextjs' }, integrations: { root: 'services/appview', framework: 'go', entrypoint: 'cmd/integrations/main.go', buildCommand: 'native build', functions: { 'cmd/integrations/main.go': { maxDuration: 300, regions: ['sfo1'] } } } }, rewrites: [{ source: '/v1/semble/(.*)', destination: { service: 'integrations' } }], schedules: { maintenance: { schedule: '0 * * * *' } } };
const environment = { PATH: '/bin', TANGLED_PIPELINE_KIND: 'manual', TANGLED_REF_NAME: 'dev', TANGLED_REF: 'refs/heads/dev', TANGLED_SHA: sha, TANGLED_REPO_REPO_DID: repo, TANGLED_PIPELINE_ID: 'pilot', TANGLED_INPUT_VERIFICATION_PIPELINE_ID: 'checks', TANGLED_SPINDLE_URL: 'https://spindle.tangled.network', TANGLED_VERCEL_TOPOLOGY: 'consolidated', VERCEL_ORG_ID: team, VERCEL_WEB_PROJECT_ID: project, VERCEL_WEB_TOKEN: 'platform-secret', ATCR_APP_PASSWORD: 'registry-secret', LICHEN_GIT_SSH_KEY: 'unrelated-secret' };
const platformImage = receipt.vcrImage.replace('/social-wire-appview@', '/integrations@');
const outputConfig = { runtime: 'container', handler: platformImage, maxDuration: 300, regions: ['sfo1'] };
const configPath = 'services/integrations/functions/container.func/.vc-config.json';
function writeOutput(directory, config = outputConfig, path = configPath) { mkdirSync(join(directory, path, '..'), { recursive: true }); writeFileSync(join(directory, path), JSON.stringify(config)); }

test('prebuilt override preserves native services, resources, routes and branch maintenance schedules', () => {
  const configuration = prebuiltPilotConfiguration(native, receipt, context);
  assert.deepEqual(configuration.services.integrations, { root: 'services/appview', runtime: 'container', entrypoint: 'Dockerfile.integrations.accepted', functions: { 'Dockerfile.integrations.accepted': { maxDuration: 300, regions: ['sfo1'] } } });
  configuration.services.integrations = native.services.integrations;
  assert.deepEqual(configuration.schedules, native.schedules);
  assert.deepEqual(Object.keys(configuration.schedules), ['maintenance']);
  assert.deepEqual(configuration, { ...native, env: { ...native.env, PORT: '8081' } });
  assert.equal(native.env.PORT, undefined);
  assert.deepEqual(native.schedules, { maintenance: { schedule: '0 * * * *' } });
  for (const patch of [{ vcrRuntimeVerified: false }, { vcrImage: 'vcr.vercel.com/team/project/image:latest' }, { vcrDigest: `sha256:${'d'.repeat(64)}` }]) assert.throws(() => prebuiltPilotConfiguration(native, { ...receipt, ...patch }, context));
  assert.throws(() => prebuiltPilotConfiguration(native, receipt, { ...context, branch: 'main' }));
});

test('accepted build output binds only integrations to exact mirrored digest and limits', () => {
  const directory = mkdtempSync(join(tmpdir(), 'pilot-output-test-'));
  try {
    writeOutput(directory);
    assert.equal(verifyContainerBuildOutput(directory, platformImage).handler, platformImage);
    for (const patch of [{ handler: `${receipt.vcrImage}bad` }, { maxDuration: 800 }, { regions: ['iad1'] }, { command: ['/other'] }]) {
      writeOutput(directory, { ...outputConfig, ...patch });
      assert.throws(() => verifyContainerBuildOutput(directory, platformImage));
    }
    writeOutput(directory); writeOutput(directory, outputConfig, 'services/reader/functions/container.func/.vc-config.json');
    assert.throws(() => verifyContainerBuildOutput(directory, platformImage), /only the integrations/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

function fixture() {
  const calls = [], domains = [];
  const options = { environment,
    checkout: () => ({ commit: sha, tree }), wait: async () => calls.push(['checks']),
    prepare: (_cwd, archive) => { mkdirSync(archive, { recursive: true }); writeFileSync(join(archive, 'vercel.ts'), 'source config'); },
    verifyDomains: () => domains.push('checked'),
    verifyImport: (accepted, image) => { assert.equal(accepted, receipt); assert.equal(image, platformImage); calls.push(['verify-import']); return { platformImage, platformDigest: digest, platformImportVerified: true, applicationRebuilt: false }; },
    verify: candidate => { assert.equal(candidate.url, 'https://pilot.vercel.app'); return 'dpl_accepted'; },
    execute: (tool, args, { environment: child, cwd }) => {
      calls.push([tool, ...args]); assert.equal(child.ATCR_APP_PASSWORD, undefined); assert.equal(child.LICHEN_GIT_SSH_KEY, undefined);
      if (tool === 'git') return args[0] === 'remote' ? 'git@tangled.org:samclemente.me/the-social-wire' : `${sha}\trefs/heads/dev`;
      if (tool === 'bun') { assert.equal(child.VERCEL_TOKEN, undefined); return JSON.stringify(native); }
      assert.equal(tool, 'vercel');
      if (args[0] === 'api') return JSON.stringify(args[1].startsWith('/v9/projects/') ? { id: project, accountId: team, rootDirectory: null, name: 'the-social-wire-web' } : { id: team, slug: 'sam-clemente-s-team' });
      if (args[0] === 'build') {
        assert.equal(child.APP_ENV, 'dev'); assert.equal(child.VERCEL_GIT_COMMIT_REF, 'dev'); assert.equal(child.DEPLOY_SCHEMA_INITIALIZATION, 'false'); assert.equal(child.BUILDX_NO_DEFAULT_ATTESTATIONS, '1');
        assert.equal(readFileSync(join(cwd, 'services/appview/Dockerfile.integrations.accepted'), 'utf8'), `FROM ${receipt.vcrImage}\n`);
        assert.deepEqual(JSON.parse(readFileSync(join(cwd, 'vercel.json'), 'utf8')).schedules, native.schedules);
        writeOutput(join(cwd, '.vercel/output'));
      }
      if (args[0] === 'deploy') return 'https://pilot.vercel.app';
      return '';
    },
  };
  return { calls, domains, options };
}

test('stages only a protected verified Development revision and deploys inspected prebuilt output without activating aliases', async () => {
  const { calls, domains, options } = fixture();
  const staged = await stagePilot(receipt, options);
  assert.equal(staged.aliasesActivated, false); assert.equal(staged.applicationRebuilt, false);
  assert.ok(!calls.some(call => call[1] === 'api' && call[2].includes('/v2/teams/')));
  assert.equal(staged.deployment.id, 'dpl_accepted');
  assert.equal(staged.containerOutput.handler, platformImage);
  assert.equal(domains.length, 3);
  assert.ok(calls.find(call => call[1] === 'pull').includes('--git-branch'));
  const deployed = calls.find(call => call[1] === 'deploy');
  assert.ok(deployed.includes('--prebuilt'));
  assert.ok(deployed.includes('--archive=tgz'));
  assert.ok(deployed.includes(`integrationsImageSourceCommit=${receipt.commit}`));
  assert.ok(deployed.includes(`integrationsAtcrDigest=${receipt.digest}`));
  assert.ok(deployed.includes(`integrationsVcrDigest=${receipt.vcrDigest}`));
  assert.ok(calls.findIndex(call => call[0] === 'verify-import') < calls.findIndex(call => call[1] === 'deploy'));
  assert.equal(staged.platformImportVerified, true);
  assert.ok(calls.find(call => call[1] === 'deploy').includes('PORT=8081'));
  assert.ok(!calls.some(call => call.includes('promote') || call.includes('alias') || call.includes('production')));
  assert.ok(calls.findIndex(call => call[0] === 'checks') < calls.findIndex(call => call[1] === 'build'));
});

test('incomplete verification, changed source or unexpected VCR owner prevents deployment', async () => {
  for (const change of [
    options => { options.wait = async () => { throw new Error('checks incomplete'); }; },
    options => { options.verifyImport = () => { throw new Error('platform runtime changed'); }; },
    options => { options.checkout = () => ({ commit: sha, tree: 'd'.repeat(40) }); },
    options => { const execute = options.execute; options.execute = (tool, args, opts) => args[1]?.startsWith('/v9/projects/') ? JSON.stringify({ id: project, accountId: 'team_other', name: 'the-social-wire-web' }) : execute(tool, args, opts); },
  ]) {
    const { options, calls } = fixture(); change(options);
    await assert.rejects(stagePilot(receipt, options));
    assert.ok(!calls.some(call => call[1] === 'deploy'));
  }
  const { options } = fixture();
  await assert.rejects(stagePilot(receipt, { ...options, environment: { ...environment, TANGLED_REF_NAME: 'main', TANGLED_REF: 'refs/heads/main' } }), /Development/);
});

test('accepts the canonical knot checkout origin used by Tangled runners', async () => {
  const { options } = fixture(), execute = options.execute;
  options.execute = (tool, args, opts) => tool === 'git' && args[0] === 'remote'
    ? 'https://knot1.tangled.sh/did:plc:akmh2xiv3o33rhjl6v3iyn6n' : execute(tool, args, opts);
  assert.equal((await stagePilot(receipt, options)).aliasesActivated, false);
});

test('suppresses duplicate wrapper attestations only during the Vercel build', async () => {
  const { options } = fixture(), execute = options.execute;
  const originalEnvironment = { ...environment, BUILDX_NO_DEFAULT_ATTESTATIONS: '0' };
  options.environment = originalEnvironment;
  options.execute = (tool, args, config) => {
    assert.equal(config.environment.BUILDX_NO_DEFAULT_ATTESTATIONS, tool === 'vercel' && args[0] === 'build' ? '1' : undefined);
    return execute(tool, args, config);
  };
  options.verifyImport = (accepted, image, config) => {
    assert.equal(accepted, receipt);
    assert.equal(image, platformImage);
    assert.equal(config.environment, originalEnvironment);
    assert.equal(config.environment.BUILDX_NO_DEFAULT_ATTESTATIONS, '0');
    return { platformImage, platformDigest: digest, platformImportVerified: true, applicationRebuilt: false };
  };
  const staged = await stagePilot(receipt, options);
  assert.equal(staged.platformImportVerified, true);
  assert.equal(staged.applicationRebuilt, false);
  assert.equal(originalEnvironment.BUILDX_NO_DEFAULT_ATTESTATIONS, '0');
});
