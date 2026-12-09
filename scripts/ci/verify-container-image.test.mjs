import assert from 'node:assert/strict';
import test from 'node:test';
import { smokeEnvironment, verifyContainerImage } from './verify-container-image.mjs';

const image = `atcr.io/fixture/social-wire-appview@sha256:${'a'.repeat(64)}`;
const surfaceOf = args => args.find(value => value.startsWith('APPVIEW_SURFACE='))?.split('=')[1];

function fixture() {
  const calls = [];
  const containers = new Map();
  const run = args => {
    calls.push(args);
    if (args[0] === 'run') {
      const id = `container-${containers.size}`;
      containers.set(id, surfaceOf(args));
      return id;
    }
    const surface = containers.get(args.at(-1));
    if (args[0] === 'inspect' && args[2].includes('Ports')) return JSON.stringify({ '8081/tcp': [{ HostIp: '127.0.0.1', HostPort: '12345' }] });
    if (args[0] === 'inspect') return JSON.stringify({ OOMKilled: false, ExitCode: 0 });
    if (args[0] === 'wait') return surface === 'integrations' ? '0' : '1';
    if (args[0] === 'logs') {
      if (surface === undefined || surface === 'all') return JSON.stringify({ level: 'ERROR', msg: 'AppView stopped', error: 'APPVIEW_SURFACE must name one deployed AppView surface' });
      const stage = surface === 'scheduling' ? 'scheduling-open' : 'appview-open';
      return `${JSON.stringify({ level: 'ERROR', msg: 'AppView startup stage', surface, stage })}\n${JSON.stringify({ level: 'ERROR', msg: 'AppView stopped' })}`;
    }
    return '';
  };
  const request = async url => new Response('', { status: url.endsWith('/health') || url.endsWith('/readyz') ? 200 : url.includes('/semble/') || url.includes('/xrpc/') ? 401 : 404 });
  return { calls, containers, run, request, pause: async () => {} };
}

test('rejects mutable image references before starting a container', async () => {
  for (const image of [undefined, 'social-wire-appview:latest', 'social-wire-appview:commit-sha']) {
    await assert.rejects(verifyContainerImage(image, { run: () => assert.fail('must not execute') }), /immutable image digest/);
  }
});

test('starts every surface from the same immutable image with isolated fixtures', async () => {
  const options = fixture();
  const result = await verifyContainerImage(image, options);
  assert.deepEqual(result.surfaces, ['reader', 'publishing', 'scheduling', 'analytics', 'integrations', 'maintenance']);
  const starts = options.calls.filter(args => args[0] === 'run');
  assert.deepEqual(starts.map(surfaceOf), [undefined, 'all', 'integrations', 'reader', 'publishing', 'scheduling', 'analytics', 'maintenance']);
  for (const args of starts) {
    assert.equal(args.at(-1), image);
    assert.ok(args.includes('--read-only'));
    assert.ok(args.includes('--cap-drop=ALL'));
    assert.ok(args.includes('RUNTIME_MODE=serverless'));
    assert.ok(args.includes('DATABASE_BACKEND=turso'));
  }
  assert.ok(starts.find(args => surfaceOf(args) === 'integrations').includes('127.0.0.1::8081'));
  assert.ok(!starts.filter(args => surfaceOf(args) !== 'integrations').some(args => args.includes('--publish')));
  assert.equal(smokeEnvironment.JOBS_RUNNER_MODE, 'external');
  assert.ok(options.calls.some(args => args[0] === 'kill' && args[1] === '--signal=TERM'));
  const removed = options.calls.filter(args => args[0] === 'rm').map(args => args.at(-1));
  assert.deepEqual(removed.sort(), [...options.containers.keys()].sort());
});

test('fails when the image serves without a surface or with the combined surface', async () => {
  const options = fixture();
  const original = options.run;
  options.run = args => args[0] === 'wait' && options.containers.get(args.at(-1)) === undefined ? '0' : original(args);
  await assert.rejects(verifyContainerImage(image, options), /unset or combined surface/);
  assert.deepEqual(options.calls.at(-1), ['rm', '--force', 'container-0']);
});

test('fails when a store-backed surface starts as another surface', async () => {
  const options = fixture();
  const original = options.run;
  options.run = args => {
    if (args[0] === 'logs' && options.containers.get(args.at(-1)) === 'analytics') return JSON.stringify({ level: 'ERROR', msg: 'AppView startup stage', surface: 'reader', stage: 'appview-open' });
    return original(args);
  };
  await assert.rejects(verifyContainerImage(image, options), /analytics did not reach its store startup stage/);
});

test('cleans up when a route leaks into the integrations surface', async () => {
  const options = fixture();
  options.request = async url => new Response('', { status: url.endsWith('/readyz') || url.endsWith('/health') ? 200 : 401 });
  await assert.rejects(verifyContainerImage(image, options), /bootstrap-stream/);
  assert.equal(options.calls.at(-1)[0], 'rm');
});

test('requires a clean integrations exit after SIGTERM', async () => {
  const options = fixture();
  const original = options.run;
  options.run = args => args[0] === 'wait' && options.containers.get(args.at(-1)) === 'integrations' ? '137' : original(args);
  await assert.rejects(verifyContainerImage(image, options), /SIGTERM/);
});
