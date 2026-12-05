export const DEVELOPMENT_TEAM_ID = 'team_bkhdFggoSZpUiLHe0aLuShOR';
export const DEVELOPMENT_PROJECT_ID = 'prj_LvFeZ9T0TFKITd8TmARy0a0sj8nV';

const maximumBytes = 2 * 1024 * 1024;
const knownCodes = new Set(['bad_request', 'forbidden', 'not_found', 'rate_limited', 'feature_blocked', 'service_unavailable', 'static_schedule', 'schedule_already_active']);

export class DevelopmentScheduleError extends Error {
  constructor(category, status, code) {
    super('Development schedule request failed.');
    this.name = 'DevelopmentScheduleError';
    this.safeFailure = { category, ...(Number.isInteger(status) && { status }), ...(knownCodes.has(code) && { code }) };
  }
}

async function boundedJSON(response) {
  const length = response.headers.get('content-length');
  if (length && Number(length) > maximumBytes) {
    await response.body?.cancel().catch(() => {});
    throw new DevelopmentScheduleError('response-too-large');
  }
  const reader = response.body?.getReader();
  if (!reader) throw new DevelopmentScheduleError('invalid-response');
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximumBytes) {
        await reader.cancel().catch(() => {});
        throw new DevelopmentScheduleError('response-too-large');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let value;
  try { value = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new DevelopmentScheduleError('invalid-response'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new DevelopmentScheduleError('invalid-response');
  return value;
}

/** Calls only the fixed Development creator track, without CLI user discovery. */
export async function requestDevelopmentSchedule(action, creatorUID, { token, request = fetch } = {}) {
  if (!['inspect', 'list', 'disable'].includes(action) || typeof creatorUID !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(creatorUID) ||
    typeof token !== 'string' || !token.trim() || /[\r\n]/.test(token)) throw new DevelopmentScheduleError('invalid-configuration');
  const path = action === 'list' ? '/v1/schedules' : `/v1/schedules/maintenance${action === 'disable' ? '/disable' : ''}`;
  const url = new URL(path, 'https://vercel-schedules.com');
  for (const [key, value] of Object.entries({ teamId: DEVELOPMENT_TEAM_ID, projectId: DEVELOPMENT_PROJECT_ID, namespace: 'default', branch: 'dev', user: creatorUID })) url.searchParams.set(key, value);
  if (action === 'list') url.searchParams.set('limit', '100');
  try {
    const response = await request(url, { method: action === 'disable' ? 'POST' : 'GET', redirect: 'error',
      headers: { Authorization: `Bearer ${token}`, 'x-vss-client': 'cli' }, signal: AbortSignal.timeout(30_000) });
    if (response.status !== 200) {
      let code;
      try { code = (await boundedJSON(response)).error?.code; } catch { /* Error payloads are never exposed. */ }
      throw new DevelopmentScheduleError('http-error', response.status, code);
    }
    return await boundedJSON(response);
  } catch (error) {
    if (error instanceof DevelopmentScheduleError) throw error;
    throw new DevelopmentScheduleError('request-failed');
  }
}
