import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { containerSurfaces, surfaceVariable } from './container-artifact.mjs';

// These deliberately unusable endpoints prove each surface starts without real
// stores. No developer environment or application credentials are forwarded.
export const smokeEnvironment = Object.freeze({
  APP_ENV: 'dev', RUNTIME_MODE: 'serverless', JOBS_RUNNER_MODE: 'external',
  JOBS_SECRET: 'container-jobs-fixture-only-000000000000',
  CRON_SECRET: 'container-cron-fixture-only-000000000000',
  LATR_IOS_PROXY_URL: 'https://latr.invalid',
  DATABASE_BACKEND: 'turso', BIND_HOST: '0.0.0.0', PORT: '8081',
  TURSO_DATABASE_URL: 'https://appview.invalid', TURSO_AUTH_TOKEN: 'fixture-appview',
  SCHEDULING_TURSO_DATABASE_URL: 'https://scheduling.invalid', SCHEDULING_TURSO_AUTH_TOKEN: 'fixture-scheduling',
  PDS_ATTESTATION_RECEIPT_SECRET: 'container-smoke-fixture-only-000000000000',
});

const isolation = ['--platform', 'linux/amd64', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges'];
const environmentArgs = surface => [...Object.entries(smokeEnvironment), ...(surface === undefined ? [] : [[surfaceVariable, surface]])]
  .flatMap(([key, value]) => ['--env', `${key}=${value}`]);

// The runtime logs to stderr, which `docker logs` replays on its own stderr.
const docker = args => {
  const result = spawnSync('docker', args, { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.error || result.status !== 0) throw new Error(`docker ${args[0]} failed during container smoke verification.`);
  return (args[0] === 'logs' ? `${result.stdout}\n${result.stderr}` : result.stdout).trim();
};

function logRecords(raw) {
  return raw.split('\n').flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
}

// Integrations opens no store, so it serves real routes in isolation.
async function verifyIntegrationsSurface(image, { run, request, pause }) {
  let container;
  try {
    container = run(['run', '--detach', ...isolation, '--publish', '127.0.0.1::8081', ...environmentArgs('integrations'), image]);
    const binding = JSON.parse(run(['inspect', '--format', '{{json .NetworkSettings.Ports}}', container]));
    const port = binding['8081/tcp']?.find(value => value.HostIp === '127.0.0.1')?.HostPort;
    assert.match(port ?? '', /^\d+$/, 'Container must publish only a loopback smoke port');
    const origin = `http://127.0.0.1:${port}`;
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        const response = await request(`${origin}/readyz`, { signal: AbortSignal.timeout(1000) });
        ready = response.status === 200;
        await response.text();
        if (ready) break;
      } catch { /* Startup may still be binding its socket. */ }
      await pause(100);
    }
    if (!ready) {
      const state = JSON.parse(run(['inspect', '--format', '{{json .State}}', container]));
      throw new Error(`Integrations surface did not become ready (exit ${state.ExitCode}): ${run(['logs', container])}`);
    }
    for (const [path, status] of [['/health', 200], ['/v1/semble/collections', 401], ['/xrpc/link.latr.bookmarks.listBookmarks', 401], ['/v1/appview/bootstrap-stream', 404], ['/internal/jobs/scheduling', 404]]) {
      const response = await request(`${origin}${path}`, { signal: AbortSignal.timeout(5000) });
      assert.equal(response.status, status, path);
      await response.text();
    }
    run(['kill', '--signal=TERM', container]);
    assert.equal(run(['wait', container]), '0', 'SIGTERM must exit gracefully');
    const state = JSON.parse(run(['inspect', '--format', '{{json .State}}', container]));
    assert.equal(state.OOMKilled, false);
    assert.equal(state.ExitCode, 0);
  } finally {
    if (container) run(['rm', '--force', container]);
  }
}

// Store-backed surfaces cannot become ready against unusable endpoints. Prove
// the image dispatches to that surface and reaches its first store stage; the
// staged Development deployment proves real readiness for every surface.
function verifyStoreSurface(image, surface, { run }) {
  let container;
  try {
    container = run(['run', '--detach', ...isolation, ...environmentArgs(surface), image]);
    const exit = run(['wait', container]);
    const records = logRecords(run(['logs', container]));
    assert.notEqual(exit, '0', `${surface} must not serve without its stores`);
    assert.ok(records.some(record => record.msg === 'AppView startup stage' && record.surface === surface && record.level === 'ERROR' &&
      ['appview-open', 'appview-schema', 'scheduling-open'].includes(record.stage)), `${surface} did not reach its store startup stage`);
  } finally {
    if (container) run(['rm', '--force', container]);
  }
}

function verifyRejectsUnknownSurface(image, { run }) {
  for (const surface of [undefined, 'all']) {
    let container;
    try {
      container = run(['run', '--detach', ...isolation, ...environmentArgs(surface), image]);
      assert.notEqual(run(['wait', container]), '0', 'The image must refuse an unset or combined surface');
      assert.ok(logRecords(run(['logs', container])).some(record => record.msg === 'AppView stopped' && /APPVIEW_SURFACE/.test(record.error ?? '')),
        'The image must explain an invalid surface');
    } finally {
      if (container) run(['rm', '--force', container]);
    }
  }
}

export async function verifyContainerImage(image, { run = docker, request = fetch, pause = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  assert.match(image ?? '', /^(?:sha256:[a-f0-9]{64}|[^\s]+@sha256:[a-f0-9]{64})$/, 'Use an immutable image digest, never a mutable tag');
  verifyRejectsUnknownSurface(image, { run });
  await verifyIntegrationsSurface(image, { run, request, pause });
  for (const surface of containerSurfaces.filter(value => value !== 'integrations')) verifyStoreSurface(image, surface, { run });
  return { image, surfaces: [...containerSurfaces], readiness: true, routes: true, gracefulShutdown: true };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(await verifyContainerImage(process.argv[2])));
}
