import assert from 'node:assert/strict';
import test from 'node:test';
import { DEVELOPMENT_PROJECT_ID, DEVELOPMENT_TEAM_ID, DevelopmentScheduleError, requestDevelopmentSchedule } from './development-schedules.mjs';

const token = 'private-test-token';
const uid = 'creator_123';
const ok = value => new Response(JSON.stringify(value), { status: 200 });

for (const action of ['inspect', 'list', 'disable']) {
  test(`${action} uses only the exact Development creator track and authenticated provider`, async () => {
    let calls = 0;
    const result = await requestDevelopmentSchedule(action, uid, { token, request: async (input, options) => {
      calls++;
      const url = new URL(input);
      assert.equal(url.origin, 'https://vercel-schedules.com');
      assert.equal(url.pathname, action === 'list' ? '/v1/schedules' : `/v1/schedules/maintenance${action === 'disable' ? '/disable' : ''}`);
      assert.deepEqual(Object.fromEntries(url.searchParams), { teamId: DEVELOPMENT_TEAM_ID, projectId: DEVELOPMENT_PROJECT_ID, namespace: 'default', branch: 'dev', user: uid, ...(action === 'list' && { limit: '100' }) });
      assert.equal(options.method, action === 'disable' ? 'POST' : 'GET');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, `Bearer ${token}`);
      assert.equal(options.headers['x-vss-client'], 'cli');
      assert.equal(options.body, undefined);
      assert.ok(options.signal instanceof AbortSignal);
      return ok({ state: 'inactive' });
    } });
    assert.deepEqual(result, { state: 'inactive' });
    assert.equal(calls, 1);
  });
}

test('invalid inputs fail before any request, including unsupported Production operations', async () => {
  for (const [action, creator, credential] of [['enable', uid, token], ['production', uid, token], ['delete', uid, token], ['inspect', '../prod', token], ['inspect', '', token], ['inspect', 123, token], ['inspect', uid, ''], ['inspect', uid, 'bad\nheader'], ['inspect', uid, undefined]]) {
    await assert.rejects(requestDevelopmentSchedule(action, creator, { token: credential, request: () => { assert.fail('HTTP attempted'); } }), error => error instanceof DevelopmentScheduleError && error.safeFailure.category === 'invalid-configuration');
  }
});

test('HTTP errors expose only known codes and status, never provider messages or credentials', async () => {
  for (const code of ['forbidden', `secret-${token}`]) {
    await assert.rejects(requestDevelopmentSchedule('inspect', uid, { token, request: async () => new Response(JSON.stringify({ error: { code, message: token } }), { status: 403 }) }), error => {
      assert.deepEqual(error.safeFailure, { category: 'http-error', status: 403, ...(code === 'forbidden' && { code }) });
      assert.equal(`${error.stack}${JSON.stringify(error)}`.includes(token), false);
      assert.equal(error.cause, undefined);
      return true;
    });
  }
});

test('network failures and timeouts are sanitized and uncertain disable is never retried', async () => {
  for (const failure of [new Error(token), new DOMException(token, 'TimeoutError')]) {
    let calls = 0;
    await assert.rejects(requestDevelopmentSchedule('disable', uid, { token, request: async () => { calls++; throw failure; } }), error => {
      assert.deepEqual(error.safeFailure, { category: 'request-failed' });
      assert.equal(`${error.stack}${JSON.stringify(error)}`.includes(token), false);
      return true;
    });
    assert.equal(calls, 1);
  }
});

test('stream and declared response sizes are bounded', async () => {
  for (const response of [new Response('small', { headers: { 'content-length': '2097153' } }), new Response(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(2097153)); controller.close(); } }))]) {
    await assert.rejects(requestDevelopmentSchedule('list', uid, { token, request: async () => response }), error => error.safeFailure.category === 'response-too-large');
  }
});

test('malformed JSON and non-object success payloads fail closed', async () => {
  for (const body of ['secret-invalid', 'null', '[]', 'true']) {
    await assert.rejects(requestDevelopmentSchedule('inspect', uid, { token, request: async () => new Response(body) }), error => error.safeFailure.category === 'invalid-response');
  }
});

test('only HTTP 200 counts as success, including redirects and other success codes', async () => {
  for (const status of [201, 202, 204, 302, 503]) {
    let calls = 0;
    await assert.rejects(requestDevelopmentSchedule('disable', uid, { token, request: async () => { calls++; return new Response(status === 204 ? null : '{}', { status }); } }), error => error.safeFailure.category === 'http-error' && error.safeFailure.status === status);
    assert.equal(calls, 1);
  }
});
