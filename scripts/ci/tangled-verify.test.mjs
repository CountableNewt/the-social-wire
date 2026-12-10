import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runVerification, verificationCommands, verificationEnvironment, verifyCheckout, verifyProductionParity } from './tangled-verify.mjs';

const commit = 'a'.repeat(40), tree = 'b'.repeat(40);

test('requires the exact immutable checkout and a clean tracked tree', () => {
  const readGit = args => args[0] === 'status' ? '' : args.at(-1).includes('tree') ? tree : commit;
  assert.deepEqual(verifyCheckout(commit, { readGit }), { commit, tree });
  for (const expected of ['', 'main', '-HEAD', 'f'.repeat(39), 'f'.repeat(40)]) {
    assert.throws(() => verifyCheckout(expected, { readGit }));
  }
  assert.throws(() => verifyCheckout(commit, { readGit: args => args[0] === 'status' ? ' M source.go' : readGit(args) }));
});

test('real checkout rejects tracked edits and additional untracked source', () => {
  const directory = mkdtempSync(join(tmpdir(), 'tangled-checkout-test-'));
  const git = args => execFileSync('git', args, { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  try {
    git(['init', '-q']);
    git(['config', 'user.email', 'ci@example.invalid']);
    git(['config', 'user.name', 'CI Fixture']);
    writeFileSync(join(directory, 'source.txt'), 'original\n');
    git(['add', 'source.txt']);
    git(['commit', '-qm', 'fixture']);
    const expected = git(['rev-parse', 'HEAD']);
    assert.equal(verifyCheckout(expected, { cwd: directory }).commit, expected);
    writeFileSync(join(directory, 'additional.txt'), 'uncommitted source\n');
    assert.throws(() => verifyCheckout(expected, { cwd: directory }), /Source differs/);
    rmSync(join(directory, 'additional.txt'));
    writeFileSync(join(directory, 'source.txt'), 'changed\n');
    assert.throws(() => verifyCheckout(expected, { cwd: directory }), /Source differs/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('does not pass deployment or application credentials to verification children', () => {
  const environment = verificationEnvironment({ PATH: '/bin', CI: 'true', TANGLED_SHA: commit,
    ATCR_APP_PASSWORD: 'secret', ATCR_DEVICE_SECRET: 'secret', ATCR_PUBLISH_HANDLE: 'samclemente.me',
    VERCEL_TOKEN: 'secret', TURSO_AUTH_TOKEN: 'secret', SCHEDULING_TURSO_AUTH_TOKEN: 'secret',
    SCHEDULING_STORAGE_KEY: 'secret', SOCIAL_DRAFT_STORAGE_KEY: 'secret',
    SOCIAL_DRAFT_REKEY_RECOVERY_KEY: 'secret', GATEWAY_APPVIEW_INTERNAL_SECRET: 'secret',
    BLOB_READ_WRITE_TOKEN: 'secret', CRON_SECRET: 'secret', JOBS_SECRET: 'secret',
    PDS_ATTESTATION_RECEIPT_SECRET: 'secret', LATR_GATEWAY_API_KEY: 'secret', GH_TOKEN: 'secret' });
  assert.deepEqual(environment, { PATH: '/bin', CI: 'true', TANGLED_SHA: commit });
});

test('retains pinned Go tooling, readonly module graph, formatting, vet and tests', () => {
  const [[command, args]] = verificationCommands('go', '/repo with spaces');
  assert.equal(command, 'docker');
  assert.ok(args.includes('golang:1.27-bookworm'));
  assert.ok(args.includes('type=bind,src=/repo with spaces,dst=/workspace,readonly'));
  assert.ok(args.includes('GOFLAGS=-mod=readonly'));
  assert.match(args.at(-1), /gofmt -l cmd internal/);
  assert.match(args.at(-1), /go test -vet=all -count=1 \.\/\.\.\./);
  assert.deepEqual(verificationCommands('web', '/repo'), [['bash', ['scripts/ci/verify-runtime-images.sh', 'web']]]);
  assert.deepEqual(verificationCommands('web-tests', '/repo'), [['bash', ['scripts/ci/verify-runtime-images.sh', 'web-tests']]]);
  assert.deepEqual(verificationCommands('web-image', '/repo'), [['bash', ['scripts/ci/verify-runtime-images.sh', 'web-image']]]);
  assert.deepEqual(verificationCommands('appview-image', '/repo'), [['bash', ['scripts/ci/verify-runtime-images.sh', 'appview']]]);
  assert.throws(() => verificationCommands('arbitrary-shell', '/repo'));
});

test('emits a receipt only after parity and every command succeeds on an unchanged checkout', () => {
  const calls = [];
  const options = { environment: { TANGLED_SHA: commit }, checkout: expected => {
    assert.equal(expected, commit); return { commit, tree };
  }, parity: () => calls.push('parity'), execute: command => calls.push(command) };
  assert.deepEqual(runVerification('web', options), { version: 1, target: 'web', commit, tree });
  assert.equal(calls[0], 'parity');
  assert.equal(calls.at(-1), 'bash');
  assert.throws(() => runVerification('web', { ...options, parity: () => { throw new Error('missing Development patch'); } }));
  assert.throws(() => runVerification('web', { ...options, execute: () => { throw new Error('failed check'); } }));
  let checkouts = 0;
  assert.throws(() => runVerification('web', { ...options, checkout: () => ({ commit, tree: checkouts++ ? 'c'.repeat(40) : tree }) }));
});

test('Production parity uses current Development guard and complete remote history', () => {
  const commands = [], reads = [];
  const readGit = args => {
    reads.push(args);
    if (args.includes('--is-shallow-repository')) return 'true';
    if (args[0] === 'show') return '// trusted Development guard\n';
    return 'd'.repeat(40);
  };
  verifyProductionParity({ TANGLED_PIPELINE_KIND: 'pull_request', TANGLED_PR_TARGET_BRANCH: 'main', TANGLED_SHA: commit }, '/repo',
    (command, args) => commands.push([command, args]), { readGit });
  assert.deepEqual(commands[0], ['git', ['fetch', '--unshallow', '--no-tags', 'origin']]);
  assert.deepEqual(commands[1], ['git', ['fetch', '--no-tags', 'origin', '+refs/heads/dev:refs/remotes/origin/dev', '+refs/heads/main:refs/remotes/origin/main']]);
  assert.ok(reads.some(args => args[0] === 'show' && args[1] === 'refs/remotes/origin/dev:scripts/ci/development-parity.mjs'));
  assert.deepEqual(commands[2][1].slice(1), ['--base', 'd'.repeat(40), '--head', commit, '--development', 'refs/remotes/origin/dev']);
  assert.throws(() => verifyProductionParity({ TANGLED_REF_NAME: 'main', TANGLED_SHA: commit }, '/repo', () => { throw new Error('fetch failed'); }, { readGit }));
  verifyProductionParity({ TANGLED_REF_NAME: 'dev', TANGLED_SHA: commit }, '/repo', () => assert.fail('Development cannot run Production parity'), { readGit: () => assert.fail('unexpected git read') });
});

test('the trusted executable checks the complete protected main push against Development', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'tangled-main-parity-'));
  const run = (tool, args) => execFileSync(tool, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const git = args => run('git', args);
  const addCommit = name => {
    writeFileSync(join(cwd, name), name);
    git(['add', name]);
    git(['commit', '-qm', name]);
    return git(['rev-parse', 'HEAD']);
  };
  try {
    git(['init', '-qb', 'main']);
    git(['config', 'user.email', 'ci@example.invalid']);
    git(['config', 'user.name', 'CI Fixture']);
    mkdirSync(join(cwd, 'scripts/ci'), { recursive: true });
    copyFileSync(new URL('./development-parity.mjs', import.meta.url), join(cwd, 'scripts/ci/development-parity.mjs'));
    git(['add', 'scripts']);
    const base = addCommit('base');
    git(['switch', '-qc', 'dev']);
    addCommit('second-change');
    git(['switch', '-q', 'main']);
    addCommit('first-change');
    const head = addCommit('second-change');
    git(['remote', 'add', 'origin', '.']);
    const env = { TANGLED_REF_NAME: 'main', TANGLED_PIPELINE_KIND: 'push', TANGLED_SHA: head };
    verifyProductionParity(env, cwd, run);
    assert.throws(() => verifyProductionParity(env, cwd, run, { pushBase: base }), /missing from Development/);
    git(['switch', '-q', 'dev']);
    const development = addCommit('first-change');
    git(['switch', '-q', 'main']);
    verifyProductionParity(env, cwd, run, { pushBase: base });
    assert.throws(() => verifyProductionParity(env, cwd, run, { pushBase: development }), /must be an ancestor/);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
