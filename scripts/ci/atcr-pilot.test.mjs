import test from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { pilotContext, pilotEnvironment, runPilot, command } from './atcr-pilot.mjs';

const sha = 'a'.repeat(40), tree = 'b'.repeat(40), imageID = `sha256:${'c'.repeat(64)}`;
const pulledID = `sha256:${'d'.repeat(64)}`, configDigest = `sha256:${'f'.repeat(64)}`;
const runtime = { Config: { User: '65532:65532', Entrypoint: ['/appview'] }, RootFS: { Type: 'layers', Layers: [`sha256:${'e'.repeat(64)}`] }, Os: 'linux', Architecture: 'amd64' };
const manifest = JSON.stringify({ schemaVersion: 2, config: { digest: configDigest }, layers: [] });
const digest = `sha256:${createHash('sha256').update(manifest).digest('hex')}`;
const environment = { PATH: '/bin', HOME: '/tmp/home', TANGLED_PIPELINE_KIND: 'manual', TANGLED_REF_NAME: 'dev', TANGLED_REF: 'refs/heads/dev',
  TANGLED_SHA: sha, TANGLED_REPO_REPO_DID: 'did:plc:k5ntnrs3u7ttf2zzdod4bdln', TANGLED_PIPELINE_ID: 'pipeline', ATCR_PUBLISH_HANDLE: 'samclemente.me', ATCR_APP_PASSWORD: 'private-password',
  VERCEL_TOKEN: 'private-vercel', FUTURE_SECRET: 'private-future' };
function fixture(overrides = {}) {
  const calls = [], removed = [];
  const execute = (cmd, args, options) => {
    calls.push({ cmd, args, options });
    if (cmd === 'git') return `${sha}\trefs/heads/dev`;
    if (args[0] === 'image' && args[1] === 'inspect') return JSON.stringify([{ ...runtime, Id: args.at(-1).includes('@') ? pulledID : imageID }]);
    if (args.includes('--raw')) { assert.equal(options.trim, false); return manifest; }
    if (args.includes('{{json .Manifest}}')) return JSON.stringify({ digest });
    return '';
  };
  return { calls, removed, options: { cwd: '/workspace', environment, execute, checkout: () => ({ commit: sha, tree }),
    createDirectory: () => '/tmp/isolated', removeDirectory: path => removed.push(path), ...overrides } };
}

test('only a protected dev push or manual dev run with registry credentials can publish', () => {
  assert.equal(pilotContext(environment).sha, sha);
  assert.equal(pilotContext({ ...environment, TANGLED_PIPELINE_KIND: 'push' }).sha, sha);
  for (const patch of [{ TANGLED_PIPELINE_KIND: 'pull_request' }, { TANGLED_PIPELINE_KIND: undefined }, { TANGLED_REF_NAME: 'main' }, { TANGLED_REF: 'refs/heads/main' },
    { TANGLED_SHA: 'aaaa' }, { TANGLED_REPO_REPO_DID: 'did:plc:other' }, { TANGLED_PIPELINE_SOURCE: 'did:plc:fork' }, { ATCR_PUBLISH_HANDLE: 'bad/path' }, { ATCR_APP_PASSWORD: '' }, { ATCR_APP_PASSWORD: 'secret\nargument' }]) {
    assert.throws(() => pilotContext({ ...environment, ...patch }));
  }
});

test('environment allowlist excludes all unrelated secrets and host docker config', () => {
  assert.deepEqual(pilotEnvironment({ ...environment, DOCKER_CONFIG: '/host/auth', DOCKER_HOST: 'remote' }, '/isolated'),
    { PATH: '/bin', HOME: '/tmp/home', DOCKER_CONFIG: '/isolated' });
});

test('tests built image, publishes, pulls immutable image and tests again with isolated auth', async () => {
  const { calls, removed, options } = fixture();
  const receipt = await runPilot(options);
  assert.equal(receipt.image, `atcr.io/samclemente.me/social-wire-appview@${digest}`);
  assert.equal(receipt.deployment, 'not-deployed');
  assert.equal(receipt.latestTag, 'atcr.io/samclemente.me/social-wire-appview:latest');
  assert.equal(receipt.latestDigest, receipt.digest);
  assert.equal(receipt.imageID, pulledID);
  assert.equal(receipt.acceptedLocalImageID, imageID);
  assert.notEqual(receipt.imageID, configDigest);
  const login = calls.find(call => call.args[0] === 'login');
  assert.equal(login.options.input, 'private-password\n');
  assert.equal(login.options.environment.DOCKER_CONFIG, '/tmp/isolated/registry');
  const smokes = calls.filter(call => call.cmd === process.execPath);
  assert.equal(smokes.length, 2);
  assert.equal(smokes[0].args[1], imageID);
  assert.equal(smokes[1].args[1], receipt.image);
  const latestPush = calls.findIndex(call => call.args[0] === 'push' && call.args[1] === receipt.latestTag);
  assert.ok(latestPush > calls.findLastIndex(call => call.cmd === process.execPath));
  assert.ok(calls.some(call => call.args.includes('--provenance=false') && call.args.includes('--load')));
  for (const call of calls) {
    assert.equal(call.options.environment.ATCR_APP_PASSWORD, undefined);
    assert.equal(call.options.environment.ATCR_DEVICE_SECRET, undefined);
    assert.equal(call.options.environment.VERCEL_TOKEN, undefined);
    assert.equal(call.options.environment.FUTURE_SECRET, undefined);
    assert.ok(!JSON.stringify(call.args).includes('private-'));
    if (call.cmd === process.execPath || call.args[0] === 'buildx' && call.args[1] === 'build') assert.equal(call.options.environment.DOCKER_CONFIG, '/tmp/isolated/build');
  }
  assert.ok(calls.findIndex(call => call.args[0] === 'image' && call.args[1] === 'rm') < calls.findIndex(call => call.args[0] === 'pull'));
  assert.deepEqual(removed, ['/tmp/isolated']);
});

test('never publishes when acceptance fails, and removes credentials on failure', async () => {
  const setup = fixture();
  const execute = setup.options.execute;
  setup.options.execute = (cmd, args, options) => {
    if (cmd === process.execPath) throw new Error('smoke failed');
    return execute(cmd, args, options);
  };
  await assert.rejects(runPilot(setup.options), /smoke failed/);
  assert.ok(!setup.calls.some(call => call.args[0] === 'login' || call.args[0] === 'push'));
  assert.deepEqual(setup.removed, ['/tmp/isolated']);
});

test('rejects source changes before publishing', async () => {
  let count = 0;
  const setup = fixture({ checkout: () => ({ commit: sha, tree: count++ ? 'e'.repeat(40) : tree }) });
  await assert.rejects(runPilot(setup.options), /Source changed/);
  assert.ok(!setup.calls.some(call => call.args[0] === 'push'));
});

test('rejects registry content that differs from the tested runtime', async () => {
  const setup = fixture(), execute = setup.options.execute;
  setup.options.execute = (cmd, args, options) => args.includes('--raw')
    ? JSON.stringify({ schemaVersion: 2, config: { digest }, layers: [] }) : execute(cmd, args, options);
  await assert.rejects(runPilot(setup.options), /Published manifest/);
  assert.ok(!setup.calls.some(call => call.args[0] === 'pull'));
});

test('command errors suppress subprocess output and credential data', () => {
  assert.throws(() => command(process.execPath, ['-e', "console.error('private-password');process.exit(1)"], { environment: {}, capture: true }),
    error => !error.message.includes('private-password') && error.message.includes('publication stopped'));
});

test('rejects manifest digest mismatch and preserves exact raw command bytes', async () => {
  const setup = fixture(), execute = setup.options.execute;
  setup.options.execute = (cmd, args, options) => args.includes('--raw') ? `${manifest}\n` : execute(cmd, args, options);
  await assert.rejects(runPilot(setup.options), /Published manifest/);
  assert.equal(command(process.execPath, ['-e', "process.stdout.write('raw\\n')"], { environment: {}, capture: true, trim: false }), 'raw\n');
});


test('device secret uses identical stdin registry protocol and stays out of child environments', async () => {
  const secret = 'atcr_device_fixture-secret';
  const setup = fixture({ environment: { ...environment, ATCR_APP_PASSWORD: '', ATCR_DEVICE_SECRET: secret } });
  const receipt = await runPilot(setup.options);
  assert.equal(setup.calls.find(call => call.args[0] === 'login').options.input, `${secret}\n`);
  assert.equal(JSON.stringify(receipt).includes(secret), false);
  for (const call of setup.calls) {
    assert.equal(call.options.environment.ATCR_DEVICE_SECRET, undefined);
    assert.equal(JSON.stringify(call.args).includes(secret), false);
  }
  for (const patch of [{ ATCR_DEVICE_SECRET: secret }, { ATCR_APP_PASSWORD: '', ATCR_DEVICE_SECRET: 'wrong-prefix' },
    { ATCR_APP_PASSWORD: '', ATCR_DEVICE_SECRET: 'atcr_device_bad\nsecret' }]) {
    assert.throws(() => pilotContext({ ...environment, ...patch }));
  }
});


test('fresh pull must preserve full runtime configuration and filesystem layers', async () => {
  for (const change of [{ Config: { ...runtime.Config, User: '0' } }, { RootFS: { ...runtime.RootFS, Layers: [`sha256:${'0'.repeat(64)}`] } }]) {
    const setup = fixture(), execute = setup.options.execute;
    setup.options.execute = (cmd, args, options) => args[0] === 'image' && args[1] === 'inspect' && args.at(-1).includes('@')
      ? JSON.stringify([{ ...runtime, ...change, Id: pulledID }]) : execute(cmd, args, options);
    await assert.rejects(runPilot(setup.options), /Pulled image differs/);
    assert.equal(setup.calls.filter(call => call.cmd === process.execPath).length, 1);
  }
});

test('a stale Development run cannot promote latest', async () => {
  const setup = fixture(), execute = setup.options.execute;
  setup.options.execute = (cmd, args, options) => cmd === 'git' ? `${'0'.repeat(40)}\trefs/heads/dev` : execute(cmd, args, options);
  await assert.rejects(runPilot(setup.options), /Development moved/);
  assert.equal(setup.calls.some(call => call.args[0] === 'push' && call.args[1].endsWith(':latest')), false);
});

test('latest must resolve to the accepted digest', async () => {
  const setup = fixture(), execute = setup.options.execute;
  setup.options.execute = (cmd, args, options) => args.includes('{{json .Manifest}}') && args.at(-1).endsWith(':latest')
    ? JSON.stringify({ digest: `sha256:${'0'.repeat(64)}` }) : execute(cmd, args, options);
  await assert.rejects(runPilot(setup.options), /Latest tag differs/);
});

test('a failed hosted verification permits only the credential-free local build and smoke', async () => {
  const setup = fixture();
  setup.options.beforePublication = async () => {
    assert.ok(setup.calls.some(call => call.cmd === process.execPath));
    throw new Error('verification shard failed');
  };
  await assert.rejects(runPilot(setup.options), /verification shard failed/);
  assert.ok(!setup.calls.some(call => call.args[0] === 'login' || call.args[0] === 'push'));
  assert.deepEqual(setup.removed, ['/tmp/isolated']);
});
