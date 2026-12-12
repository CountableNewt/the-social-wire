import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  appliedDigest, expectedDigest, migrateReleaseSchema, migrationDecision, parseDigest, taskConfiguration, taskDeploymentURL, verifyTaskResponse,
} from './release-schema.mjs';

const digest = 'a'.repeat(64);
const other = 'b'.repeat(64);
const sha = 'c'.repeat(40);
const dev = { branch: 'dev', target: 'preview', appEnv: 'dev', sha, topology: 'consolidated' };
const prod = { branch: 'main', target: 'production', appEnv: 'prod', sha, topology: 'consolidated' };

test('fingerprints are strict lowercase SHA-256 values or null', () => {
  assert.equal(parseDigest(digest), digest);
  assert.equal(parseDigest(null), null);
  for (const value of ['A'.repeat(64), 'a'.repeat(63), undefined, 42]) assert.throws(() => parseDigest(value));
});

test('only changed or missing fingerprints migrate, and Production waits for Development', () => {
  assert.deepEqual(migrationDecision({ branch: 'dev', expected: digest, applied: digest }), { required: false, reason: 'schema-unchanged' });
  assert.deepEqual(migrationDecision({ branch: 'dev', expected: digest, applied: other }), { required: true, reason: 'schema-changed' });
  assert.deepEqual(migrationDecision({ branch: 'dev', expected: digest, applied: null }), { required: true, reason: 'fingerprint-missing' });
  assert.deepEqual(migrationDecision({ branch: 'main', expected: digest, applied: other, development: digest }), { required: true, reason: 'schema-changed' });
  assert.throws(() => migrationDecision({ branch: 'main', expected: digest, applied: other, development: other }), /Development has not applied/);
  assert.throws(() => migrationDecision({ branch: 'main', expected: digest, applied: digest, development: null }), /Development has not applied/);
});

test('the live fingerprint is read with redirects refused and bounded parsing', async () => {
  const calls = [];
  const respond = (status, body) => async (url, options) => { calls.push([String(url), options.redirect]); return new Response(body, { status }); };
  assert.equal(await appliedDigest('https://api.testing.thesocialwire.app', respond(200, JSON.stringify({ service: 'appview', digest }))), digest);
  assert.deepEqual(calls[0], ['https://api.testing.thesocialwire.app/schemaz', 'error']);
  assert.equal(await appliedDigest('https://api.testing.thesocialwire.app', respond(200, JSON.stringify({ service: 'appview', digest: null }))), null);
  assert.equal(await appliedDigest('https://api.testing.thesocialwire.app', respond(404, 'Not Found')), null);
  await assert.rejects(appliedDigest('https://api.testing.thesocialwire.app', respond(503, '')), /cannot be determined/);
  await assert.rejects(appliedDigest('https://api.testing.thesocialwire.app', respond(200, JSON.stringify({ service: 'web', digest }))), /Unexpected/);
  await assert.rejects(appliedDigest('https://api.testing.thesocialwire.app', respond(200, 'x'.repeat(5000))), /too large/);
});

test('the expected fingerprint is built from read-only source in an isolated toolchain', () => {
  let call;
  const value = expectedDigest('/checkout', { execute: (tool, args, options) => { call = { tool, args, options }; return `go: downloading\n{"digest":"${digest}"}`; } });
  assert.equal(value, digest);
  assert.equal(call.tool, 'docker');
  assert.ok(call.args.includes('type=bind,src=/checkout,dst=/src,readonly'));
  assert.deepEqual(call.args.slice(-3), ['go', 'run', './cmd/schema-digest']);
});

test('task configurations bind exactly one environment and keep the dispatcher declared', () => {
  const development = taskConfiguration(dev, digest, new Date().toISOString());
  assert.equal(development.env.DEVELOPMENT_SCHEMA_TASK, 'true');
  assert.equal(development.env.PRODUCTION_SCHEMA_TASK, undefined);
  assert.equal(development.env.SCHEDULING_PUBLIC_ORIGIN, 'https://api.testing.thesocialwire.app');
  assert.equal(development.schedules.maintenance.schedule, '0 * * * *');
  const production = taskConfiguration(prod, digest, new Date().toISOString());
  assert.equal(production.env.PRODUCTION_SCHEMA_TASK, 'true');
  assert.equal(production.env.DEVELOPMENT_SCHEMA_TASK, undefined);
  assert.equal(production.env.APP_ENV, 'prod');
  assert.equal(production.schedules.maintenance.schedule, '*/15 * * * *');
  assert.deepEqual(Object.keys(production.services), ['schema-initializer']);
  assert.throws(() => taskConfiguration({ ...prod, target: 'preview' }, digest, new Date().toISOString()));
  assert.throws(() => taskConfiguration(dev, 'nope', new Date().toISOString()));
});

test('task receipts must confirm the environment, revision and recorded fingerprint', () => {
  const base = { environment: 'dev', revision: sha, schema: 'scheduling-turso-v2-calendar-mirrors', digest };
  verifyTaskResponse({ ...base, ready: true }, 'preflight', dev, digest);
  verifyTaskResponse({ ...base, initialized: true, appliedDigest: digest }, 'initialize', dev, digest);
  assert.throws(() => verifyTaskResponse({ ...base, initialized: true, appliedDigest: other }, 'initialize', dev, digest));
  assert.throws(() => verifyTaskResponse({ ...base, initialized: true }, 'initialize', dev, digest));
  assert.throws(() => verifyTaskResponse({ ...base, environment: 'prod', ready: true }, 'preflight', dev, digest));
  assert.throws(() => verifyTaskResponse({ ...base, digest: other, ready: true }, 'preflight', dev, digest));
});

test('task deployment origins must be unique canonical Vercel URLs', () => {
  assert.equal(taskDeploymentURL('https://the-social-wire-web-abc123def-sam-clemente-s-team.vercel.app'), 'https://the-social-wire-web-abc123def-sam-clemente-s-team.vercel.app');
  for (const raw of ['https://testing.thesocialwire.app', 'http://the-social-wire-web-abc123def-sam-clemente-s-team.vercel.app', 'https://the-social-wire-web-abc123def-sam-clemente-s-team.vercel.app/x']) {
    assert.throws(() => taskDeploymentURL(raw));
  }
});

function repository() {
  const cwd = mkdtempSync(join(tmpdir(), 'release-schema-'));
  const git = args => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git(['init', '-q', '-b', 'dev']);
  git(['config', 'user.email', 'ci@example.test']); git(['config', 'user.name', 'CI']);
  writeFileSync(join(cwd, 'README.md'), 'fixture\n');
  git(['add', '.']); git(['commit', '-q', '-m', 'fixture']);
  return { cwd, head: git(['rev-parse', 'HEAD']) };
}

test('unchanged schemas skip the task without any Vercel or schedule call', async () => {
  const { cwd, head } = repository();
  try {
    const receipt = await migrateReleaseSchema({
      context: { ...dev, sha: head }, cwd, environment: { PATH: process.env.PATH, VERCEL_WEB_TOKEN: 'secret' },
      execute: (tool, args, options) => {
        assert.equal(tool, 'git', 'only checkout verification may run');
        return execFileSync(tool, args, { cwd: options.cwd, encoding: 'utf8' }).trim();
      },
      request: async () => assert.fail('no provider requests when unchanged'),
      digestOf: () => digest, readApplied: async () => digest,
      report: () => assert.fail('no recovery receipt when nothing ran'),
    });
    assert.deepEqual(receipt, { environment: 'dev', revision: head, digest, migrated: false, reason: 'schema-unchanged' });
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('Production refuses to migrate ahead of Development before touching Vercel', async () => {
  const { cwd, head } = repository();
  try {
    const origins = [];
    await assert.rejects(migrateReleaseSchema({
      context: { ...prod, sha: head }, cwd, environment: { PATH: process.env.PATH, VERCEL_WEB_TOKEN: 'secret' },
      execute: (tool, args, options) => {
        assert.equal(tool, 'git');
        return execFileSync(tool, args, { cwd: options.cwd, encoding: 'utf8' }).trim();
      },
      digestOf: () => digest,
      readApplied: async origin => { origins.push(origin); return other; },
    }), /Development has not applied/);
    assert.deepEqual(origins, ['https://api.thesocialwire.app', 'https://api.testing.thesocialwire.app']);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('the release context must be the consolidated protected topology with credentials', async () => {
  await assert.rejects(migrateReleaseSchema({ context: { ...dev, topology: 'legacy' }, environment: { VERCEL_WEB_TOKEN: 'x' } }), /consolidated protected release/);
  await assert.rejects(migrateReleaseSchema({ context: dev, environment: {} }), /consolidated protected release/);
});
