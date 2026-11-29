import assert from 'node:assert/strict';
import test from 'node:test';
import { smokeEnvironment, verifyIntegrationsImage } from './verify-integrations-image.mjs';

const image = `atcr.io/fixture/integrations@sha256:${'a'.repeat(64)}`;

function fixture() {
  const calls = [];
  const run = args => {
    calls.push(args);
    if (args[0] === 'run') return 'container-fixture';
    if (args[0] === 'inspect' && args[2].includes('Ports')) return JSON.stringify({ '8081/tcp': [{ HostIp: '127.0.0.1', HostPort: '12345' }] });
    if (args[0] === 'inspect') return JSON.stringify({ OOMKilled: false, ExitCode: 0 });
    if (args[0] === 'wait') return '0';
    return '';
  };
  const request = async url => new Response('', { status: url.endsWith('/health') || url.endsWith('/readyz') ? 200 : url.includes('/semble/') || url.includes('/xrpc/') ? 401 : 404 });
  return { calls, run, request, pause: async () => {} };
}

test('rejects mutable image references before starting a container', async () => {
  for (const image of [undefined, 'integrations:latest', 'integrations:commit-sha']) {
    await assert.rejects(verifyIntegrationsImage(image, { run: () => assert.fail('must not execute') }), /immutable image digest/);
  }
});

test('tests immutable artifact with isolated fixtures and graceful shutdown', async () => {
  const options = fixture();
  assert.equal((await verifyIntegrationsImage(image, options)).gracefulShutdown, true);
  const args = options.calls[0];
  assert.ok(args.includes('--read-only'));
  assert.ok(args.includes('--cap-drop=ALL'));
  assert.ok(args.includes('127.0.0.1::8081'));
  assert.ok(args.includes('RUNTIME_MODE=serverless'));
  assert.ok(args.includes('DATABASE_BACKEND=turso'));
  assert.equal(smokeEnvironment.JOBS_RUNNER_MODE, 'external');
  assert.deepEqual(options.calls.at(-1), ['rm', '--force', 'container-fixture']);
  assert.ok(options.calls.some(args => args.join(' ') === 'kill --signal=TERM container-fixture'));
});

test('cleans up when a route leaks into the integrations surface', async () => {
  const options = fixture();
  options.request = async url => new Response('', { status: url.endsWith('/readyz') || url.endsWith('/health') ? 200 : 401 });
  await assert.rejects(verifyIntegrationsImage(image, options), /bootstrap-stream/);
  assert.deepEqual(options.calls.at(-1), ['rm', '--force', 'container-fixture']);
});

test('requires a clean exit after SIGTERM', async () => {
  const options = fixture();
  const original = options.run;
  options.run = args => args[0] === 'wait' ? '137' : original(args);
  await assert.rejects(verifyIntegrationsImage(image, options), /SIGTERM/);
  assert.deepEqual(options.calls.at(-1), ['rm', '--force', 'container-fixture']);
});
