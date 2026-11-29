import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// These deliberately unusable endpoints prove integrations starts without opening
// either store. No developer environment or application credentials are forwarded.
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

const docker = args => execFileSync('docker', args, {
  encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'],
}).trim();

export async function verifyIntegrationsImage(image, { run = docker, request = fetch, pause = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  assert.match(image ?? '', /^(?:sha256:[a-f0-9]{64}|[^\s]+@sha256:[a-f0-9]{64})$/, 'Use an immutable image digest, never a mutable tag');
  let container;
  try {
    container = run(['run', '--detach', '--platform', 'linux/amd64', '--read-only', '--cap-drop=ALL',
      '--security-opt=no-new-privileges', '--publish', '127.0.0.1::8081',
      ...Object.entries(smokeEnvironment).flatMap(([key, value]) => ['--env', `${key}=${value}`]), image]);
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
      throw new Error(`Integrations image did not become ready (exit ${state.ExitCode}): ${run(['logs', container])}`);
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
    return { image, readiness: true, routes: true, gracefulShutdown: true };
  } finally {
    if (container) run(['rm', '--force', container]);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(await verifyIntegrationsImage(process.argv[2])));
}
