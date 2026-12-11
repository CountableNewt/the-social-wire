import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const appview = 'tsw-prod-appview-libsql-countablenewt.aws-us-west-2.turso.io';
const scheduling = 'tsw-prod-scheduling-libsql-countablenewt.aws-us-west-2.turso.io';
const project = 'prj_LvFeZ9T0TFKITd8TmARy0a0sj8nV';
export const schema = 'scheduling-turso-v2-calendar-mirrors';
const sha = /^[a-f0-9]{40}$/;
const canonical = 'https://knot.samclemente.me/did:plc:xghnhpt5boypce72rghkjuzn';
const requiredSecrets = ['TURSO_AUTH_TOKEN', 'SCHEDULING_TURSO_AUTH_TOKEN', 'SCHEDULING_STORAGE_KEY', 'SOCIAL_DRAFT_STORAGE_KEY',
  'JOBS_SECRET', 'CRON_SECRET', 'BLOB_READ_WRITE_TOKEN', 'PDS_ATTESTATION_RECEIPT_SECRET'];

function sameDatabase(raw, host) {
  return ['https', 'libsql', 'turso'].some(protocol => raw === `${protocol}://${host}` || raw === `${protocol}://${host}/`);
}

export function verifyBuild(env, plan, now = Date.now()) {
  if (env.VERCEL !== '1' || env.VERCEL_ENV !== 'production' || env.VERCEL_GIT_COMMIT_REF !== 'main' ||
    env.APP_ENV !== 'prod' || env.VERCEL_PROJECT_ID && env.VERCEL_PROJECT_ID !== project ||
    env.DATABASE_BACKEND !== 'turso' || env.RUNTIME_MODE !== 'serverless' || env.JOBS_RUNNER_MODE !== 'external' ||
    env.SOCIAL_DRAFTS_ENABLED !== 'true' || env.SOCIAL_DRAFT_STORAGE_BACKEND !== 'vercel-blob' ||
    env.SCHEDULING_PUBLIC_ORIGIN !== 'https://api.thesocialwire.app' ||
    !sameDatabase(env.TURSO_DATABASE_URL, appview) || !sameDatabase(env.SCHEDULING_TURSO_DATABASE_URL, scheduling) ||
    requiredSecrets.some(key => !env[key]?.trim()) || !/^[A-Za-z0-9+/]{43}=$/.test(env.SCHEDULING_STORAGE_KEY) ||
    !sha.test(plan.main) || !sha.test(plan.dev) || !sha.test(plan.tree) || !/^[a-f0-9]{64}$/.test(plan.binary) ||
    !/^[A-Za-z0-9._~-]{1,128}$/.test(plan.pipeline) || !Number.isSafeInteger(plan.expires) ||
    plan.expires <= now || plan.expires > now + 15 * 60_000) throw new Error('Production schema build identity or configuration did not match.');
}

export function verifyHeads(refs, plan) {
  const expected = [`${plan.main}\trefs/heads/main`, `${plan.dev}\trefs/heads/dev`].sort();
  if (refs.trim().split('\n').sort().join('\n') !== expected.join('\n')) throw new Error('Protected source changed before migration.');
}

async function scalar(host, token, sql) {
  const response = await fetch(`https://${host}/v2/pipeline`, { method: 'POST', redirect: 'error',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({ requests: [{ type: 'execute', stmt: { sql } }, { type: 'close' }] }) });
  if (!response.ok) throw new Error('Production schema readback failed.');
  const result = (await response.json()).results?.[0];
  const rows = result?.response?.result?.rows;
  if (result?.type !== 'ok' || rows?.length !== 1 || rows[0].length !== 1) throw new Error('Production schema result is incomplete.');
  return rows[0][0].value;
}

export async function runBuild(env, plan) {
  verifyBuild(env, plan);
  const executable = resolve('AppView');
  if (createHash('sha256').update(readFileSync(executable)).digest('hex') !== plan.binary) throw new Error('Initializer binary digest differs from CI.');
  const checkHeads = () => verifyHeads(execFileSync('git', ['ls-remote', '--exit-code', canonical, 'refs/heads/dev', 'refs/heads/main'],
    { encoding: 'utf8', timeout: 20_000, env: { PATH: env.PATH, HOME: env.HOME, GIT_TERMINAL_PROMPT: '0' } }), plan);
  await migrateAndVerify(env, plan, scalar, checkHeads, () => {
    chmodSync(executable, 0o700);
    // Keep SQL, vault and token diagnostics out of provider build output.
    execFileSync(executable, ['--initialize-only'], { env, stdio: 'ignore', timeout: 300_000 });
  });
  mkdirSync('public', { recursive: false });
  writeFileSync('public/schema-receipt.json', JSON.stringify({ main: plan.main, dev: plan.dev, tree: plan.tree, pipeline: plan.pipeline, schema, verified: true }), { flag: 'wx' });
}

export async function migrateAndVerify(env, plan, read, checkHeads, initialize) {
  verifyBuild(env, plan);
  const appMarker = () => read(appview, env.TURSO_AUTH_TOKEN, 'SELECT version FROM appview_schema_readiness WHERE singleton=1');
  const scheduleMarker = () => read(scheduling, env.SCHEDULING_TURSO_AUTH_TOKEN, 'SELECT version FROM scheduler_schema_readiness WHERE singleton=1');
  const before = await scheduleMarker();
  if (!['scheduling-turso-v1', schema].includes(before) || await appMarker() !== 'appview-turso-v3') throw new Error('Unexpected Production schema baseline.');
  verifyBuild(env, plan);
  checkHeads();
  if (before !== schema) {
    initialize();
  }
  if (await appMarker() !== 'appview-turso-v3' || await scheduleMarker() !== schema ||
    await read(scheduling, env.SCHEDULING_TURSO_AUTH_TOKEN, "SELECT count(*) FROM sqlite_schema WHERE (type='table' AND name='calendar_mirrors') OR (type='index' AND name IN ('calendar_mirrors_due','calendar_mirrors_source'))") !== '3')
    throw new Error('Production schema readback did not confirm the migration.');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try { await runBuild(process.env, JSON.parse(readFileSync('schema-plan.json', 'utf8'))); }
  catch { console.error('Production schema task did not issue a verified receipt. Inspect both schema markers before retrying.'); process.exitCode = 1; }
}
