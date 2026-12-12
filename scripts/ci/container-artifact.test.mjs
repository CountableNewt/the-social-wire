import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { applyContainerArtifact, artifactPath, containerArtifactManifest, containerImageInputs, containerSurfaces, readContainerArtifact,
  validateContainerArtifact, verifyContainerArtifactSource, verifyContainerBuildOutput, writeContainerWrappers } from './container-artifact.mjs';

const commit = 'a'.repeat(40), tree = 'b'.repeat(40), digest = `sha256:${'c'.repeat(64)}`;
const vcrImage = `vcr.vercel.com/sam-clemente-s-team/the-social-wire-web/social-wire-appview@${digest}`;
function artifact() {
  return { version: 2, service: 'appview', repository: 'did:plc:xghnhpt5boypce72rghkjuzn', surfaces: [...containerSurfaces],
    source: { commit, tree, pipeline: '3npilot' },
    atcr: { image: `atcr.io/samclemente.me/social-wire-appview@${digest}`, digest },
    vcr: { image: vcrImage, digest },
    development: { deploymentId: 'dpl_accepted', url: 'https://accepted.vercel.app', projectId: 'prj_LvFeZ9T0TFKITd8TmARy0a0sj8nV', commit,
      branch: 'dev', target: 'preview', readyState: 'READY', vcrImage, surfacesHealthy: true } };
}
const goService = surface => ({ root: 'services/appview', framework: 'go', entrypoint: `cmd/${surface}/main.go`, buildCommand: `bash scripts/vercel-build.sh ${surface}`,
  functions: { [`cmd/${surface}/main.go`]: { maxDuration: 300, regions: ['sfo1'] } } });
const native = { regions: ['sfo1'], env: { RUNTIME_MODE: 'serverless', DATABASE_BACKEND: 'turso', JOBS_RUNNER_MODE: 'external' },
  services: { web: { framework: 'nextjs' }, ...Object.fromEntries(containerSurfaces.map(surface => [surface, goService(surface)])) },
  rewrites: [{ source: '/v1/semble/(.*)', destination: { service: 'appview' } }], schedules: { maintenance: { schedule: '*/15 * * * *' } } };

test('requires immutable reviewed namespaces, every surface and matching Development acceptance', () => {
  assert.equal(validateContainerArtifact(artifact()).service, 'appview');
  const mutations = [
    value => { value.version = 1; }, value => { value.service = 'integrations'; },
    value => { value.surfaces = ['integrations']; }, value => { value.surfaces = [...containerSurfaces, 'reader']; },
    value => { value.atcr.image = 'atcr.io/samclemente.me/social-wire-appview:latest'; },
    value => { value.atcr.image = value.atcr.image.replace('/social-wire-appview@', '/social-wire-integrations@'); },
    value => { value.vcr.image = value.vcr.image.replace('/social-wire-appview@', '/social-wire-integrations@'); },
    value => { value.vcr.image = value.vcr.image.replace('sam-clemente-s-team', 'another-team'); },
    value => { value.source.commit = 'dev'; }, value => { value.source.tree = ''; },
    value => { value.source.pipeline = ''; }, value => { value.development.projectId = 'prj_other'; },
    value => { value.development.commit = 'd'.repeat(40); }, value => { value.development.target = 'production'; },
    value => { value.development.surfacesHealthy = false; }, value => { value.development.vcrImage = `${value.vcr.image}bad`; },
    value => { value.development.url = 'https://accepted.vercel.app.attacker.example'; },
    value => { value.development.url = 'https://user:secret@accepted.vercel.app'; },
    value => { value.development.url = 'https://accepted.vercel.app/?secret=credential'; },
  ];
  for (const mutate of mutations) { const value = artifact(); mutate(value); assert.throws(() => validateContainerArtifact(value)); }
});

test('optional manifest loading keeps absent sources native and rejects malformed present records', () => {
  const directory = mkdtempSync(join(tmpdir(), 'container-manifest-load-'));
  try {
    assert.equal(readContainerArtifact(directory), null);
    assert.deepEqual(readContainerArtifact(directory, JSON.stringify(artifact())), artifact());
    assert.throws(() => readContainerArtifact(directory, 'private-invalid-json'), /valid JSON/);
    mkdirSync(join(directory, 'config'));
    const path = join(directory, artifactPath);
    writeFileSync(path, 'private-invalid-json');
    assert.throws(() => readContainerArtifact(directory), error => error.message.includes('valid JSON') && !error.message.includes('private-invalid-json'));
    writeFileSync(path, JSON.stringify(artifact()));
    assert.deepEqual(readContainerArtifact(directory), artifact());
    assert.throws(() => readContainerArtifact(directory, JSON.stringify(artifact())), /not both/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('output inspection requires one container Function per surface with its own platform image', () => {
  const directory = mkdtempSync(join(tmpdir(), 'container-output-'));
  const images = Object.fromEntries(containerSurfaces.map((surface, index) =>
    [surface, `vcr.vercel.com/sam-clemente-s-team/the-social-wire-web/${surface}@sha256:${String(index).repeat(64)}`]));
  const write = (surface, change = {}) => {
    const path = join(directory, `services/${surface}/functions/container.func`); mkdirSync(path, { recursive: true });
    writeFileSync(join(path, '.vc-config.json'), JSON.stringify({ runtime: 'container', handler: images[surface], maxDuration: 300, regions: ['sfo1'], ...change }));
  };
  try {
    for (const surface of containerSurfaces) write(surface);
    const output = verifyContainerBuildOutput(directory, images);
    assert.deepEqual(Object.keys(output), [...containerSurfaces]);
    assert.equal(output.appview.handler, images.appview);
    for (const change of [{ handler: 'mutable:latest' }, { handler: images.appview.replace('/appview@', '/reader@') }, { command: ['/other'] }, { maxDuration: 900 }, { regions: ['iad1'] }]) {
      write('appview', change);
      assert.throws(() => verifyContainerBuildOutput(directory, images));
    }
    write('appview');
    rmSync(join(directory, 'services/appview'), { recursive: true });
    assert.throws(() => verifyContainerBuildOutput(directory, images), /one container Function per AppView surface/);
    write('appview');
    const nativeFunction = join(directory, 'services/appview/functions/main.func'); mkdirSync(nativeFunction, { recursive: true });
    writeFileSync(join(nativeFunction, '.vc-config.json'), JSON.stringify({ runtime: 'executable', handler: 'bootstrap' }));
    assert.throws(() => verifyContainerBuildOutput(directory, images), /native AppView Function/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('both environments run every Go service from the same accepted digest while preserving routes and schedules', () => {
  for (const context of [{ branch: 'dev', target: 'preview', appEnv: 'dev' }, { branch: 'main', target: 'production', appEnv: 'prod' }]) {
    const { config, wrappers } = applyContainerArtifact(native, artifact(), context);
    for (const surface of containerSurfaces) {
      assert.deepEqual(config.services[surface], { root: 'services/appview', runtime: 'container', entrypoint: `Dockerfile.${surface}.accepted`,
        functions: { [`Dockerfile.${surface}.accepted`]: { maxDuration: 300, regions: ['sfo1'] } } });
      assert.equal(wrappers[surface], `FROM ${vcrImage}\nENV APPVIEW_SURFACE=${surface}\n`);
    }
    assert.equal(config.env.PORT, '8081');
    const restored = structuredClone(config); Object.assign(restored.services, structuredClone(native.services)); delete restored.env.PORT;
    assert.deepEqual(restored, native);
  }
  assert.equal(native.env.PORT, undefined);
  for (const context of [{ branch: 'feature', target: 'preview', appEnv: 'dev' }, { branch: 'main', target: 'preview', appEnv: 'prod' }, { branch: 'dev', target: 'production', appEnv: 'dev' }]) assert.throws(() => applyContainerArtifact(native, artifact(), context));
  const changed = structuredClone(native); changed.services.appview.functions['cmd/appview/main.go'].maxDuration = 900;
  assert.throws(() => applyContainerArtifact(changed, artifact(), { branch: 'main', target: 'production', appEnv: 'prod' }), /appview/);
  const extra = structuredClone(native); extra.services.worker = goService('worker');
  assert.throws(() => applyContainerArtifact(extra, artifact(), { branch: 'dev', target: 'preview', appEnv: 'dev' }), /Every Go service/);
});

test('wrappers are written once per surface and never overwrite an existing file', () => {
  const directory = mkdtempSync(join(tmpdir(), 'container-wrappers-'));
  try {
    const { wrappers } = applyContainerArtifact(native, artifact(), { branch: 'dev', target: 'preview', appEnv: 'dev' });
    writeContainerWrappers(directory, wrappers);
    for (const surface of containerSurfaces) assert.equal(readFileSync(join(directory, `services/appview/Dockerfile.${surface}.accepted`), 'utf8'), wrappers[surface]);
    assert.throws(() => writeContainerWrappers(directory, wrappers), /EEXIST/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('manifest generation requires a healthy staged candidate for the exact source', () => {
  const staged = { repository: 'did:plc:xghnhpt5boypce72rghkjuzn', commit, tree, pipeline: '3npilot', image: artifact().atcr.image, digest,
    vcrImage, vcrDigest: digest, surfacesHealthy: true,
    deployment: { id: 'dpl_accepted', url: 'https://accepted.vercel.app', project: 'prj_LvFeZ9T0TFKITd8TmARy0a0sj8nV' } };
  assert.deepEqual(containerArtifactManifest(staged), artifact());
  assert.throws(() => containerArtifactManifest({ ...staged, surfacesHealthy: false }));
  assert.throws(() => containerArtifactManifest({ ...staged, deployment: { ...staged.deployment, project: 'prj_other' } }));
});

test('source proof binds the accepted tree and all Docker inputs, separately from checkout cleanliness', () => {
  const reads = [];
  const readGit = args => {
    reads.push(args);
    if (args[0] === 'diff') return '';
    return args.at(-1).includes('tree') ? tree : args.at(-1).startsWith('HEAD') ? 'd'.repeat(40) : commit;
  };
  assert.equal(verifyContainerArtifactSource(artifact(), { readGit }).releaseCommit, 'd'.repeat(40));
  assert.deepEqual(reads.at(-1), ['diff', '--name-only', commit, 'd'.repeat(40), '--', ...containerImageInputs]);
  assert.ok(!reads.some(args => args[0] === 'status'));
  assert.throws(() => verifyContainerArtifactSource(artifact(), { readGit: args => args.at(-1).includes('tree') ? 'e'.repeat(40) : readGit(args) }), /commit\/tree/);
});

test('real Git source proof allows release-only changes and rejects every changed image input', () => {
  const directory = mkdtempSync(join(tmpdir(), 'container-artifact-test-'));
  const git = args => execFileSync('git', args, { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const files = containerImageInputs.map(path => ['services/appview/cmd/container', 'services/appview/internal'].includes(path) ? `${path}/source.go` : path);
  const write = (path, value) => { mkdirSync(dirname(join(directory, path)), { recursive: true }); writeFileSync(join(directory, path), value); };
  try {
    git(['init', '-q']); git(['config', 'user.email', 'ci@example.invalid']); git(['config', 'user.name', 'Fixture']);
    for (const path of files) write(path, 'original\n');
    git(['add', '.']); git(['commit', '-qm', 'accepted image source']);
    const value = artifact(); value.source.commit = git(['rev-parse', 'HEAD']); value.source.tree = git(['rev-parse', 'HEAD^{tree}']); value.development.commit = value.source.commit;
    write(artifactPath, 'reviewed release metadata\n');
    write('services/appview/cmd/reader/main.go', 'native-only entrypoint\n');
    git(['add', '.']); git(['commit', '-qm', 'release record']);
    assert.notEqual(verifyContainerArtifactSource(value, { cwd: directory }).releaseCommit, value.source.commit);
    for (const path of files) {
      write(path, 'changed\n'); git(['add', path]); git(['commit', '-qm', 'changed image input']);
      assert.throws(() => verifyContainerArtifactSource(value, { cwd: directory }), /image inputs changed/);
      git(['revert', '--no-edit', 'HEAD']);
      verifyContainerArtifactSource(value, { cwd: directory });
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
