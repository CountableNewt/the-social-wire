import test from 'node:test';
import assert from 'node:assert/strict';
import { actionsContext, verifyRun } from './github-runs.mjs';

const repo = { full_name: 'CountableNewt/the-social-wire' };
const sha = 'a'.repeat(40);
const run = { repository: repo, head_repository: repo, head_sha: sha, id: 123, head_branch: 'dev',
  path: '.github/workflows/ci.yml', event: 'push', status: 'completed', conclusion: 'failure' };
const check = { name: 'CI — Required', head_sha: sha, conclusion: 'success' };
const verify = (overrides, jobs = [check]) => verifyRun('123', 'ci.yml', 'dev', sha, {
  request: async url => Response.json(url.includes('/jobs?') ? { jobs, total_count: jobs.length } : { ...run, ...overrides }),
});

test('manual recovery accepts failed deployment only with successful immutable CI evidence', async () => {
  assert.equal(await verify({}), sha);
  for (const change of [{ event: 'pull_request' }, { head_repository: {} }, { head_sha: 'b'.repeat(40) },
    { path: '.github/workflows/fake.yml' }, { id: 456 }, { head_branch: 'main' }, { status: 'in_progress' }]) {
    await assert.rejects(verify(change), /provenance/);
  }
  for (const jobs of [[], [check, check], [{ ...check, conclusion: 'skipped' }]]) {
    await assert.rejects(verify({}, jobs), /checks/);
  }
});

test('schema task requires exact workflow, running dispatch and branch', async () => {
  const request = async () => Response.json({ ...run, event: 'workflow_dispatch', status: 'in_progress',
    path: '.github/workflows/initialize-market-schema.yml' });
  assert.equal(await verifyRun('123', 'initialize-market-schema.yml', 'dev', sha, { request, running: true }), sha);
  await assert.rejects(verifyRun('123', 'initialize-space-schema.yml', 'dev', sha, { request, running: true }));
  await assert.rejects(verifyRun('123', 'initialize-market-schema.yml', 'dev', sha, { request }));
});

test('only canonical branch pushes may use the automatic gate', () => {
  const env = { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repo.full_name, GITHUB_REF: 'refs/heads/dev',
    GITHUB_SHA: sha, GITHUB_REF_NAME: 'dev', GITHUB_EVENT_NAME: 'push', GITHUB_RUN_ID: '123', TANGLED_VERCEL_TOPOLOGY: 'consolidated' };
  assert.equal(actionsContext(env, true).verificationPipeline, '123');
  assert.throws(() => actionsContext(env, false));
  for (const override of [{ GITHUB_EVENT_NAME: 'pull_request' }, { GITHUB_REF: 'refs/tags/dev' }, { GITHUB_REPOSITORY: 'other/fork' }]) {
    assert.throws(() => actionsContext({ ...env, ...override }, true));
  }
});
