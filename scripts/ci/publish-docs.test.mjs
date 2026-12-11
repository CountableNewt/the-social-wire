import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { publishDocumentation, publishingContext, publisherPin, cleanPublishingEnvironment, publisherGoImage } from './publish-docs.mjs';

const sha = 'a'.repeat(40), release = 'b'.repeat(40);
const archive = Buffer.from('reviewed immutable publisher archive');
const environment = {
  PATH: '/usr/bin', HOME: '/private/home',
  TANGLED_REF_NAME: 'main', TANGLED_REF: 'refs/heads/main', TANGLED_PIPELINE_KIND: 'push',
  TANGLED_SHA: sha, TANGLED_REPO_REPO_DID: 'did:plc:xghnhpt5boypce72rghkjuzn', TANGLED_PIPELINE_ID: 'pipeline-42',
  LICHEN_STATE_KEY: Buffer.alloc(32, 7).toString('base64'),
  LICHEN_GIT_SSH_KEY: '-----BEGIN OPENSSH PRIVATE KEY-----\nsecret-private-key\n-----END OPENSSH PRIVATE KEY-----',
  GITHUB_TOKEN: 'secret-github', VERCEL_WEB_TOKEN: 'secret-vercel', CUSTOM_SECRET: 'secret-custom',
};
const pin = { version: 1, repository: 'https://tangled.org/samclemente.me/lichen-publish', commit: release,
  archiveSha256: createHash('sha256').update(archive).digest('hex'),
  stateRemote: 'git@tangled.org:samclemente.me/lichen-publish', stateBranch: 'ci-state/social-wire',
  sshKnownHosts: 'tangled.org ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakePublicHostKey' };

function setup({ alter, selectedPin = pin, selectedEnvironment = environment, selectedOrigin = 'git@tangled.org:samclemente.me/the-social-wire' } = {}) {
  const calls = [];
  let tipReads = 0;
  const execute = (command, args, options) => {
    const call = { command, args, options }; calls.push(call);
    if (alter) { const result = alter(call, calls); if (result !== undefined) return result; }
    if (command === 'git' && args[0] === 'remote' && args[1] === 'get-url') return `${selectedOrigin}\n`;
    if (command === 'git' && args[0] === 'ls-remote') { tipReads++; return `ref: refs/heads/main\tHEAD\n${sha}\tHEAD\n${sha}\trefs/heads/main\n`; }
    if (command === 'git' && args[0] === 'rev-parse') return `${release}\n`;
    if (command === 'git' && args[0] === 'archive') return archive;
    return '';
  };
  const run = () => publishDocumentation({ cwd: '/source', environment: selectedEnvironment, readPin: () => selectedPin,
    execute, checkout: expected => { assert.equal(expected, sha); calls.push({ command: 'checkout', args: [], options: {} }); },
    parity: () => calls.push({ command: 'parity', args: [], options: {} }) });
  return { calls, run, tipReads: () => tipReads };
}

test('protected main publishes only after integrity, clean build, parity and current-tip checks', () => {
  const { calls, run, tipReads } = setup({ alter(call) {
    if (call.command.endsWith('/lichen-publish')) {
      const ssh = call.options.env.GIT_SSH_COMMAND;
      const keyPath = ssh.match(/ssh -i '([^']+)'/)[1];
      assert.equal(statSync(keyPath).mode & 0o777, 0o600);
      assert.equal(readFileSync(keyPath, 'utf8').trim(), environment.LICHEN_GIT_SSH_KEY);
      assert.ok(ssh.includes('StrictHostKeyChecking=yes'));
    }
  } });
  const result = run();
  assert.equal(result.commit, sha); assert.equal(result.publisherCommit, release);
  assert.equal(tipReads(), 3);
  const archiveIndex = calls.findIndex(call => call.command === 'git' && call.args[0] === 'archive');
  const buildIndex = calls.findIndex(call => call.command === 'docker' && call.args[0] === 'run');
  const publishIndex = calls.findIndex(call => call.command.endsWith('/lichen-publish'));
  assert.ok(calls.findIndex(call => call.command === 'parity') < archiveIndex);
  assert.ok(archiveIndex < buildIndex && buildIndex < publishIndex);
  const publish = calls[publishIndex];
  assert.ok(publish.args.includes('--state-remote'));
  assert.ok(publish.args.includes('ci-state/social-wire'));
  assert.equal(publish.args[publish.args.indexOf('--source-commit') + 1], sha);
  assert.equal(publish.args[publish.args.indexOf('--source-branch') + 1], 'main');
  assert.equal(publish.args[publish.args.indexOf('--source-remote') + 1], 'origin');
  assert.ok(!publish.args.includes('--serialized-run'), 'distributed state must acquire its own lock');
  assert.equal(publish.options.env.LICHEN_STATE_KEY, environment.LICHEN_STATE_KEY);
  assert.equal(publish.options.env.LICHEN_GIT_SSH_KEY, undefined);
  assert.equal(existsSync(publish.command), false, 'private workspace must be removed');
  for (const call of calls.filter(call => call.command === 'docker' || call.command === 'git' || call.command === process.execPath)) {
    const values = Object.values(call.options.env ?? {});
    for (const secret of ['secret-github', 'secret-vercel', 'secret-custom', environment.LICHEN_STATE_KEY, environment.LICHEN_GIT_SSH_KEY]) assert.ok(!values.includes(secret));
  }
  const build = calls[buildIndex];
  assert.ok(build.args.includes(publisherGoImage));
  assert.match(publisherGoImage, /^golang:1\.27-bookworm@sha256:[a-f0-9]{64}$/);
  assert.ok(build.args.includes('linux/amd64'));
  assert.ok(build.args.some(arg => arg.endsWith('dst=/workspace,readonly')));
  assert.ok(build.args.some(arg => arg.endsWith('dst=/out')));
  assert.ok(build.args.includes('GOFLAGS=-mod=readonly'));
  assert.ok(build.args.includes('GOTOOLCHAIN=local'));
  assert.ok(build.args.includes('CGO_ENABLED=0'));
  assert.equal(build.args.at(-1), 'go test ./...\ngo vet ./...\ngo build -buildvcs=false -trimpath -o /out/lichen-publish .');
  assert.ok(!build.args.some(arg => arg.includes('LICHEN_')), 'runtime secrets must not enter Docker');
  assert.ok(build.args.includes('-euxc'), 'build-stage commands should be visible without runtime secrets');
  assert.equal(setup({ selectedOrigin: 'https://knot.samclemente.me/did:plc:xghnhpt5boypce72rghkjuzn' }).run().commit, sha);
});

test('untrusted, non-main and malformed contexts cannot run children', () => {
  for (const patch of [
    { TANGLED_REF_NAME: 'dev', TANGLED_REF: 'refs/heads/dev' },
    { TANGLED_PIPELINE_KIND: 'pull_request' },
    { TANGLED_PIPELINE_SOURCE: 'did:plc:fork' },
    { TANGLED_REPO_REPO_DID: 'did:plc:other' },
    { TANGLED_SHA: 'main' }, { TANGLED_PIPELINE_ID: '' },
  ]) {
    const { calls, run } = setup({ selectedEnvironment: { ...environment, ...patch } });
    assert.throws(run); assert.equal(calls.length, 0);
  }
  assert.equal(publishingContext({ ...environment, TANGLED_PIPELINE_KIND: 'manual' }).sha, sha);
  assert.throws(setup({ selectedOrigin: 'https://knot.samclemente.me/did:plc:other' }).run, /canonical/);
});

test('integrity failure stops before checkout or building publisher code', () => {
  const { calls, run } = setup({ selectedPin: { ...pin, archiveSha256: '0'.repeat(64) } });
  assert.throws(run, /integrity/);
  assert.ok(!calls.some(call => call.command === 'docker' || (call.command === 'git' && call.args[0] === 'checkout')));
});

test('fetched ref mismatch stops before trusting the publisher archive', () => {
  const { calls, run } = setup({ alter(call) { if (call.command === 'git' && call.args[0] === 'rev-parse') return `${'c'.repeat(40)}\n`; } });
  assert.throws(run, /commit differs/);
  assert.ok(!calls.some(call => call.command === 'docker' || (call.command === 'git' && call.args[0] === 'archive')));
});

test('a branch movement during the publisher build stops before credentials or writes', () => {
  let reads = 0;
  const { calls, run } = setup({ alter(call) {
    if (call.command === 'git' && call.args[0] === 'ls-remote' && ++reads > 1) return `ref: refs/heads/main\tHEAD\n${'c'.repeat(40)}\tHEAD\n${'c'.repeat(40)}\trefs/heads/main`;
  } });
  assert.throws(run, /branch moved/);
  assert.ok(!calls.some(call => call.command.endsWith('/lichen-publish')));
});

test('secrets and insecure pin/host identities are rejected or stripped', () => {
  assert.deepEqual(cleanPublishingEnvironment(environment), { PATH: '/usr/bin', HOME: '/private/home' });
  for (const patch of [{ repository: 'https://other.test/repo' }, { commit: 'main' }, { stateBranch: 'main' }, { sshKnownHosts: 'tangled.org invalid key' }, { sshKnownHosts: '' }]) assert.throws(() => publisherPin({ ...pin, ...patch }));
  assert.throws(setup({ selectedEnvironment: { ...environment, LICHEN_STATE_KEY: '' } }).run, /32-byte/);
  assert.throws(setup({ selectedEnvironment: { ...environment, LICHEN_GIT_SSH_KEY: '' } }).run, /SSH key/);
});
