import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { applyIntegrationsArtifact, integrationsImageInputs, readIntegrationsArtifact, validateIntegrationsArtifact,
  verifyContainerBuildOutput, verifyIntegrationsArtifactSource } from './integrations-artifact.mjs';

const commit = 'a'.repeat(40), tree = 'b'.repeat(40), digest = `sha256:${'c'.repeat(64)}`;
function artifact() {
  return { version: 1, service: 'integrations', repository: 'did:plc:akmh2xiv3o33rhjl6v3iyn6n',
    source: { commit, tree, pipeline: '3npilot' },
    atcr: { image: `atcr.io/samclemente.me/social-wire-appview@${digest}`, digest },
    vcr: { image: `vcr.vercel.com/sam-clemente-s-team/the-social-wire-web/social-wire-appview@${digest}`, digest },
    development: { deploymentId: 'dpl_accepted', url: 'https://accepted.vercel.app', projectId: 'prj_LvFeZ9T0TFKITd8TmARy0a0sj8nV', commit,
      branch: 'dev', target: 'preview', readyState: 'READY', vcrImage: `vcr.vercel.com/sam-clemente-s-team/the-social-wire-web/social-wire-appview@${digest}`, integrationsHealthy: true } };
}
const native = { regions: ['sfo1'], env: { RUNTIME_MODE: 'serverless', DATABASE_BACKEND: 'turso', JOBS_RUNNER_MODE: 'external' },
  services: { web: { framework: 'nextjs' }, reader: { framework: 'go' }, integrations: { root: 'services/appview', framework: 'go', entrypoint: 'cmd/integrations/main.go', buildCommand: 'bash scripts/vercel-build.sh integrations', functions: { 'cmd/integrations/main.go': { maxDuration: 300, regions: ['sfo1'] } } } },
  rewrites: [{ source: '/v1/semble/(.*)', destination: { service: 'integrations' } }], schedules: { maintenance: { schedule: '*/15 * * * *' } } };

test('requires immutable reviewed namespaces and matching Development acceptance', () => {
  assert.equal(validateIntegrationsArtifact(artifact()).service, 'integrations');
  const mutations = [
    value => { value.atcr.image = 'atcr.io/samclemente.me/social-wire-appview:latest'; },
    value => { value.atcr.image = value.atcr.image.replace('/social-wire-appview@', '/social-wire-integrations@'); },
    value => { value.vcr.image = value.vcr.image.replace('/social-wire-appview@', '/social-wire-integrations@'); },
    value => { value.vcr.image = value.vcr.image.replace('sam-clemente-s-team', 'another-team'); },
    value => { value.source.commit = 'dev'; }, value => { value.source.tree = ''; },
    value => { value.source.pipeline = ''; }, value => { value.development.projectId = 'prj_other'; },
    value => { value.development.commit = 'd'.repeat(40); }, value => { value.development.target = 'production'; },
    value => { value.development.integrationsHealthy = false; }, value => { value.development.vcrImage = `${value.vcr.image}bad`; },
    value => { value.development.url = 'https://accepted.vercel.app.attacker.example'; },
    value => { value.development.url = 'https://user:secret@accepted.vercel.app'; },
    value => { value.development.url = 'https://accepted.vercel.app/?secret=credential'; },
  ];
  for (const mutate of mutations) { const value = artifact(); mutate(value); assert.throws(() => validateIntegrationsArtifact(value)); }
});

test('optional manifest loading keeps absent sources native and rejects malformed present records', () => {
  const directory = mkdtempSync(join(tmpdir(), 'integrations-manifest-load-'));
  try {
    assert.equal(readIntegrationsArtifact(directory), null);
    assert.deepEqual(readIntegrationsArtifact(directory, JSON.stringify(artifact())), artifact());
    assert.throws(() => readIntegrationsArtifact(directory, 'private-invalid-json'), /valid JSON/);
    mkdirSync(join(directory, 'config'));
    const path = join(directory, 'config/integrations-artifact.json');
    writeFileSync(path, 'private-invalid-json');
    assert.throws(() => readIntegrationsArtifact(directory), error => error.message.includes('valid JSON') && !error.message.includes('private-invalid-json'));
    writeFileSync(path, JSON.stringify(artifact()));
    assert.deepEqual(readIntegrationsArtifact(directory), artifact());
    assert.throws(() => readIntegrationsArtifact(directory, JSON.stringify(artifact())), /not both/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('shared output inspection rejects independent container handlers or altered runtime policy', () => {
  const directory = mkdtempSync(join(tmpdir(), 'integrations-output-'));
  const path = join(directory, 'services/integrations/functions/container.func');
  const platformImage = artifact().vcr.image.replace('/social-wire-appview@', '/integrations@');
  const config = { runtime: 'container', handler: platformImage, maxDuration: 300, regions: ['sfo1'] };
  try {
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, '.vc-config.json'), JSON.stringify(config));
    assert.equal(verifyContainerBuildOutput(directory, platformImage).handler, platformImage);
    for (const change of [{ handler: 'mutable:latest' }, { command: ['/other'] }, { maxDuration: 900 }, { regions: ['iad1'] }]) {
      writeFileSync(join(path, '.vc-config.json'), JSON.stringify({ ...config, ...change }));
      assert.throws(() => verifyContainerBuildOutput(directory, platformImage));
    }
    writeFileSync(join(path, '.vc-config.json'), JSON.stringify(config));
    const other = join(directory, 'services/reader/functions/container.func'); mkdirSync(other, { recursive: true });
    writeFileSync(join(other, '.vc-config.json'), JSON.stringify(config));
    assert.throws(() => verifyContainerBuildOutput(directory, platformImage), /only the integrations/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('both environments select the same accepted digest while preserving schedules and native siblings', () => {
  for (const context of [{ branch: 'dev', target: 'preview', appEnv: 'dev' }, { branch: 'main', target: 'production', appEnv: 'prod' }]) {
    const config = applyIntegrationsArtifact(native, artifact(), context);
    assert.equal(config.services.integrations.entrypoint, 'Dockerfile.integrations.accepted');
    assert.equal(config.services.integrations.runtime, 'container');
    assert.equal(config.services.integrations.buildCommand, undefined);
    assert.deepEqual(config.services.integrations.functions['Dockerfile.integrations.accepted'], native.services.integrations.functions['cmd/integrations/main.go']);
    const restored = structuredClone(config); restored.services.integrations = native.services.integrations; delete restored.env.PORT;
    assert.deepEqual(restored, native);
  }
  assert.equal(native.env.PORT, undefined);
  for (const context of [{ branch: 'feature', target: 'preview', appEnv: 'dev' }, { branch: 'main', target: 'preview', appEnv: 'prod' }, { branch: 'dev', target: 'production', appEnv: 'dev' }]) assert.throws(() => applyIntegrationsArtifact(native, artifact(), context));
  const changed = structuredClone(native); changed.services.integrations.functions['cmd/integrations/main.go'].maxDuration = 900;
  assert.throws(() => applyIntegrationsArtifact(changed, artifact(), { branch: 'main', target: 'production', appEnv: 'prod' }));
});

test('source proof binds the accepted tree and all Docker inputs, separately from checkout cleanliness', () => {
  const reads = [];
  const readGit = args => {
    reads.push(args);
    if (args[0] === 'diff') return '';
    return args.at(-1).includes('tree') ? tree : args.at(-1).startsWith('HEAD') ? 'd'.repeat(40) : commit;
  };
  assert.equal(verifyIntegrationsArtifactSource(artifact(), { readGit }).releaseCommit, 'd'.repeat(40));
  assert.deepEqual(reads.at(-1), ['diff', '--name-only', commit, 'd'.repeat(40), '--', ...integrationsImageInputs]);
  assert.ok(!reads.some(args => args[0] === 'status'));
  assert.throws(() => verifyIntegrationsArtifactSource(artifact(), { readGit: args => args.at(-1).includes('tree') ? 'e'.repeat(40) : readGit(args) }), /commit\/tree/);
});

test('real Git source proof allows release-only changes and rejects every changed image input', () => {
  const directory = mkdtempSync(join(tmpdir(), 'integrations-artifact-test-'));
  const git = args => execFileSync('git', args, { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const files = integrationsImageInputs.map(path => ['services/appview/cmd/integrations', 'services/appview/internal'].includes(path) ? `${path}/source.go` : path);
  const write = (path, value) => { mkdirSync(dirname(join(directory, path)), { recursive: true }); writeFileSync(join(directory, path), value); };
  try {
    git(['init', '-q']); git(['config', 'user.email', 'ci@example.invalid']); git(['config', 'user.name', 'Fixture']);
    for (const path of files) write(path, 'original\n');
    git(['add', '.']); git(['commit', '-qm', 'accepted image source']);
    const value = artifact(); value.source.commit = git(['rev-parse', 'HEAD']); value.source.tree = git(['rev-parse', 'HEAD^{tree}']); value.development.commit = value.source.commit;
    write('config/integrations-artifact.json', 'reviewed release metadata\n'); git(['add', '.']); git(['commit', '-qm', 'release record']);
    assert.notEqual(verifyIntegrationsArtifactSource(value, { cwd: directory }).releaseCommit, value.source.commit);
    for (const path of files) {
      write(path, 'changed\n'); git(['add', path]); git(['commit', '-qm', 'changed image input']);
      assert.throws(() => verifyIntegrationsArtifactSource(value, { cwd: directory }), /image inputs changed/);
      git(['revert', '--no-edit', 'HEAD']);
      verifyIntegrationsArtifactSource(value, { cwd: directory });
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
