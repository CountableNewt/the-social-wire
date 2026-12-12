import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prebuiltPilotConfiguration, stagePilot } from './stage-atcr-vercel-pilot.mjs';

const sha = 'a'.repeat(40), tree = 'b'.repeat(40), digest = `sha256:${'c'.repeat(64)}`;
const team = 'team_bkhdFggoSZpUiLHe0aLuShOR', project = 'prj_LvFeZ9T0TFKITd8TmARy0a0sj8nV';
const repo = 'did:plc:xghnhpt5boypce72rghkjuzn';
const surfaces = ['reader', 'publishing', 'scheduling', 'analytics', 'integrations', 'maintenance'];
const receipt = { version: 2, service: 'appview', environment: 'development', repository: repo, pipeline: 'pilot', commit: sha, tree, digest, imageID: digest, image: `atcr.io/samclemente.me/social-wire-appview@${digest}`, deployment: 'not-deployed', vcrImage: `vcr.vercel.com/sam-clemente-s-team/the-social-wire-web/social-wire-appview@${digest}`, vcrDigest: digest, vcrRepository: 'social-wire-appview', vcrRuntimeVerified: true };
const context = { branch: 'dev', target: 'preview', appEnv: 'dev', sha };
const goService = surface => ({ root: 'services/appview', framework: 'go', entrypoint: `cmd/${surface}/main.go`, buildCommand: 'native build', functions: { [`cmd/${surface}/main.go`]: { maxDuration: 300, regions: ['sfo1'] } } });
const native = { regions: ['sfo1'], env: { RUNTIME_MODE: 'serverless', DATABASE_BACKEND: 'turso', JOBS_RUNNER_MODE: 'external' }, services: { web: { framework: 'nextjs' }, ...Object.fromEntries(surfaces.map(surface => [surface, goService(surface)])) }, rewrites: [{ source: '/v1/semble/(.*)', destination: { service: 'integrations' } }], schedules: { maintenance: { schedule: '0 * * * *' } } };
const environment = { PATH: '/bin', TANGLED_PIPELINE_KIND: 'manual', TANGLED_REF_NAME: 'dev', TANGLED_REF: 'refs/heads/dev', TANGLED_SHA: sha, TANGLED_REPO_REPO_DID: repo, TANGLED_PIPELINE_ID: 'pilot', TANGLED_INPUT_VERIFICATION_PIPELINE_ID: 'checks', TANGLED_SPINDLE_URL: 'https://spindle.samclemente.me', TANGLED_VERCEL_TOPOLOGY: 'consolidated', VERCEL_ORG_ID: team, VERCEL_WEB_PROJECT_ID: project, VERCEL_WEB_TOKEN: 'platform-secret', ATCR_APP_PASSWORD: 'registry-secret', LICHEN_GIT_SSH_KEY: 'unrelated-secret', RELEASE_GIT_SSH_KEY: 'release-secret' };
const platformImages = Object.fromEntries(surfaces.map((surface, index) => [surface, `vcr.vercel.com/sam-clemente-s-team/the-social-wire-web/${surface}@sha256:${String(index).repeat(64)}`]));
function writeOutput(directory) {
  for (const surface of surfaces) {
    const path = join(directory, `services/${surface}/functions/container.func`); mkdirSync(path, { recursive: true });
    writeFileSync(join(path, '.vc-config.json'), JSON.stringify({ runtime: 'container', handler: platformImages[surface], maxDuration: 300, regions: ['sfo1'] }));
  }
}

test('prebuilt override moves every Go surface into the accepted image and preserves routes and branch maintenance schedules', () => {
  const { config, wrappers } = prebuiltPilotConfiguration(native, receipt, context);
  for (const surface of surfaces) {
    assert.deepEqual(config.services[surface], { root: 'services/appview', runtime: 'container', entrypoint: `Dockerfile.${surface}.accepted`, functions: { [`Dockerfile.${surface}.accepted`]: { maxDuration: 300, regions: ['sfo1'] } } });
    assert.equal(wrappers[surface], `FROM ${receipt.vcrImage}\nENV APPVIEW_SURFACE=${surface}\n`);
  }
  Object.assign(config.services, structuredClone(native.services));
  assert.deepEqual(config, { ...native, env: { ...native.env, PORT: '8081' } });
  assert.equal(native.env.PORT, undefined);
  for (const patch of [{ vcrRuntimeVerified: false }, { vcrImage: 'vcr.vercel.com/team/project/image:latest' }, { vcrDigest: `sha256:${'d'.repeat(64)}` },
    { version: 1 }, { service: 'integrations' }, { commit: 'd'.repeat(40) }, { deployment: 'ready' }]) assert.throws(() => prebuiltPilotConfiguration(native, { ...receipt, ...patch }, context));
  assert.throws(() => prebuiltPilotConfiguration(native, receipt, { ...context, branch: 'main' }));
});

function fixture() {
  const calls = [], domains = [];
  const options = { environment,
    checkout: () => ({ commit: sha, tree }), wait: async (_context, bounds) => calls.push(['checks', bounds]),
    prepare: (_cwd, archive) => { mkdirSync(archive, { recursive: true }); writeFileSync(join(archive, 'vercel.ts'), 'source config'); },
    verifyDomains: () => domains.push('checked'),
    verifyImport: (accepted, images) => { assert.equal(accepted, receipt); assert.deepEqual(images, platformImages); calls.push(['verify-import']); return { platformImages: { ...platformImages }, platformImportVerified: true, applicationRebuilt: false }; },
    verify: candidate => { assert.equal(candidate.url, 'https://pilot.vercel.app'); assert.equal(candidate.artifact, receipt); return 'dpl_accepted'; },
    execute: (tool, args, { environment: child, cwd }) => {
      calls.push([tool, ...args]);
      for (const secret of ['ATCR_APP_PASSWORD', 'LICHEN_GIT_SSH_KEY', 'RELEASE_GIT_SSH_KEY']) assert.equal(child[secret], undefined);
      if (tool === 'git') return args[0] === 'remote' ? 'git@tangled.org:samclemente.me/the-social-wire' : `${sha}\trefs/heads/dev`;
      if (tool === 'bun') { assert.equal(child.VERCEL_TOKEN, undefined); return JSON.stringify(native); }
      assert.equal(tool, 'vercel');
      if (args[0] === 'api') return JSON.stringify(args[1].startsWith('/v9/projects/') ? { id: project, accountId: team, rootDirectory: null, name: 'the-social-wire-web' } : { id: team, slug: 'sam-clemente-s-team' });
      if (args[0] === 'build') {
        assert.equal(child.APP_ENV, 'dev'); assert.equal(child.VERCEL_GIT_COMMIT_REF, 'dev'); assert.equal(child.DEPLOY_SCHEMA_INITIALIZATION, 'false'); assert.equal(child.BUILDX_NO_DEFAULT_ATTESTATIONS, '1');
        for (const surface of surfaces) assert.equal(readFileSync(join(cwd, `services/appview/Dockerfile.${surface}.accepted`), 'utf8'), `FROM ${receipt.vcrImage}\nENV APPVIEW_SURFACE=${surface}\n`);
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
  assert.equal(staged.surfacesHealthy, true);
  assert.ok(!calls.some(call => call[1] === 'api' && call[2].includes('/v2/teams/')));
  assert.equal(staged.deployment.id, 'dpl_accepted');
  assert.deepEqual(Object.keys(staged.containerOutput), surfaces);
  assert.deepEqual(staged.platformImages, platformImages);
  assert.equal(domains.length, 3);
  assert.ok(calls.find(call => call[1] === 'pull').includes('--git-branch'));
  const deployed = calls.find(call => call[1] === 'deploy');
  assert.ok(deployed.includes('--prebuilt'));
  assert.ok(deployed.includes('--archive=tgz'));
  assert.ok(deployed.includes(`appviewImageSourceCommit=${receipt.commit}`));
  assert.ok(deployed.includes(`appviewAtcrDigest=${receipt.digest}`));
  assert.ok(deployed.includes(`appviewVcrDigest=${receipt.vcrDigest}`));
  assert.ok(calls.findIndex(call => call[0] === 'verify-import') < calls.findIndex(call => call[1] === 'deploy'));
  assert.equal(staged.platformImportVerified, true);
  assert.ok(deployed.includes('PORT=8081'));
  assert.ok(!calls.some(call => call.includes('promote') || call.includes('alias') || call.includes('production')));
  assert.deepEqual(calls.find(call => call[0] === 'checks')[1], { attempts: 1, intervalMS: 0 });
  assert.ok(calls.findIndex(call => call[0] === 'checks') < calls.findIndex(call => call[1] === 'build'));
});

test('a protected Development push waits for its sibling verification before building', async () => {
  const { calls, options } = fixture();
  options.environment = { ...environment, TANGLED_PIPELINE_KIND: 'push' };
  delete options.environment.TANGLED_INPUT_VERIFICATION_PIPELINE_ID;
  const staged = await stagePilot(receipt, options);
  assert.equal(staged.surfacesHealthy, true);
  assert.equal(calls.find(call => call[0] === 'checks')[1], undefined);
});

test('incomplete verification, changed source, unverified import or unexpected VCR owner prevents deployment', async () => {
  for (const change of [
    options => { options.wait = async () => { throw new Error('checks incomplete'); }; },
    options => { options.verifyImport = () => { throw new Error('platform runtime changed'); }; },
    options => { options.verifyImport = () => ({ platformImages: { ...platformImages, reader: platformImages.analytics }, platformImportVerified: true }); },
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
    ? 'https://knot.samclemente.me/did:plc:xghnhpt5boypce72rghkjuzn' : execute(tool, args, opts);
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
  options.verifyImport = (accepted, images, config) => {
    assert.equal(accepted, receipt);
    assert.deepEqual(images, platformImages);
    assert.equal(config.environment, originalEnvironment);
    assert.equal(config.environment.BUILDX_NO_DEFAULT_ATTESTATIONS, '0');
    return { platformImages: { ...platformImages }, platformImportVerified: true, applicationRebuilt: false };
  };
  const staged = await stagePilot(receipt, options);
  assert.equal(staged.platformImportVerified, true);
  assert.equal(staged.applicationRebuilt, false);
  assert.equal(originalEnvironment.BUILDX_NO_DEFAULT_ATTESTATIONS, '0');
});
