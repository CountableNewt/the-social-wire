import test from 'node:test';
import assert from 'node:assert/strict';
import { migrateAndVerify, schema, verifyBuild, verifyHeads } from './production-schema-build.mjs';
import { productionTaskContext, taskConfig, verifyTaskPipeline } from './initialize-production-schema.mjs';

const main = 'a'.repeat(40), dev = 'b'.repeat(40), tree = 'c'.repeat(40);
const repo = 'did:plc:k5ntnrs3u7ttf2zzdod4bdln';
const workflow = 'initialize-production-schema.yml';
const plan = () => ({ main, dev, tree, pipeline:'migration', binary:'0'.repeat(64), expires:Date.now()+60_000 });
const env = { VERCEL:'1', VERCEL_ENV:'production', VERCEL_GIT_COMMIT_REF:'main', APP_ENV:'prod', DATABASE_BACKEND:'turso', RUNTIME_MODE:'serverless',
  JOBS_RUNNER_MODE:'external', SOCIAL_DRAFT_STORAGE_BACKEND:'vercel-blob', SCHEDULING_PUBLIC_ORIGIN:'https://api.thesocialwire.app',
  TURSO_DATABASE_URL:'libsql://tsw-prod-appview-libsql-countablenewt.aws-us-west-2.turso.io', SCHEDULING_TURSO_DATABASE_URL:'https://tsw-prod-scheduling-libsql-countablenewt.aws-us-west-2.turso.io',
  TURSO_AUTH_TOKEN:'test', SCHEDULING_TURSO_AUTH_TOKEN:'test', SCHEDULING_STORAGE_KEY:Buffer.alloc(32).toString('base64'), SOCIAL_DRAFT_STORAGE_KEY:Buffer.alloc(32).toString('base64'),
  JOBS_SECRET:'test', CRON_SECRET:'test-cron', BLOB_READ_WRITE_TOKEN:'test', PDS_ATTESTATION_RECEIPT_SECRET:'test' };
const ci = { CI:'true',TANGLED_SCHEMA_TASK_WORKFLOW:workflow,TANGLED_REF_NAME:'main',TANGLED_REF:'refs/heads/main',TANGLED_PIPELINE_KIND:'manual',
  TANGLED_SHA:main,TANGLED_PIPELINE_ID:'migration',TANGLED_REPO_REPO_DID:repo,TANGLED_INPUT_VERIFICATION_PIPELINE_ID:'mainproof',
  TANGLED_SPINDLE_URL:'https://spindle.tangled.network',TANGLED_VERCEL_TOPOLOGY:'consolidated',VERCEL_ORG_ID:'team_bkhdFggoSZpUiLHe0aLuShOR',
  VERCEL_WEB_PROJECT_ID:'prj_LvFeZ9T0TFKITd8TmARy0a0sj8nV',VERCEL_WEB_TOKEN:'test',TANGLED_INPUT_DEVELOPMENT_REVISION:dev,
  TANGLED_INPUT_DEVELOPMENT_VERIFICATION_PIPELINE_ID:'devproof',TANGLED_INPUT_CONFIRM_SCHEMA:schema };

test('only canonical main manual runs can target the two fixed Production databases', () => {
  productionTaskContext(ci);
  for (const overrides of [{ TANGLED_REF_NAME:'dev',TANGLED_REF:'refs/heads/dev' },{ CI:'false' },{ TANGLED_PIPELINE_KIND:'push' },
    { TANGLED_INPUT_CONFIRM_SCHEMA:'' },{ VERCEL_WEB_PROJECT_ID:'other' },{ TANGLED_SPINDLE_URL:'https://example.org' },{ TANGLED_INPUT_DEVELOPMENT_VERIFICATION_PIPELINE_ID:'' }])
    assert.throws(() => productionTaskContext({...ci,...overrides}));
  verifyBuild(env, plan());
  for (const overrides of [{VERCEL_ENV:'preview'}, {APP_ENV:'dev'}, {SCHEDULING_TURSO_DATABASE_URL:env.TURSO_DATABASE_URL},
    {TURSO_DATABASE_URL:env.TURSO_DATABASE_URL+'/unexpected'}, {VERCEL_PROJECT_ID:'prj_other'}, {SOCIAL_DRAFT_STORAGE_KEY:''}, {SOCIAL_DRAFT_STORAGE_BACKEND:'s3'}, {SCHEDULING_STORAGE_KEY:''}])
    assert.throws(() => verifyBuild({...env,...overrides}, plan()));
  assert.throws(() => verifyBuild(env, {...plan(),expires:Date.now()-1}));
  assert.deepEqual(taskConfig(),{framework:null,buildCommand:'node production-schema-build.mjs',installCommand:'true',outputDirectory:'public'});
});

test('binds only the running workflow file at the selected commit', () => {
  const context = productionTaskContext(ci);
  const item = {id:workflow,status:'running',definition:{id:workflow,source:{repo,commit:main,path:`.tangled/workflows/${workflow}`,$type:'org.tangled.ci.defs#fileSource'}}};
  const p = {id:'migration',repo,commit:main,trigger:{$type:'org.tangled.ci.trigger.manual',repo,ref:'refs/heads/main',commit:main},workflows:[item]};
  verifyTaskPipeline(p,context);
  assert.throws(() => verifyTaskPipeline({...p,workflows:[item,item]},context));
  assert.throws(() => verifyTaskPipeline({...p,workflows:[{...item,status:'pending'}]},context));
  const refs = `${dev}\trefs/heads/dev\n${main}\trefs/heads/main\n`;
  verifyHeads(refs,plan());
  assert.throws(() => verifyHeads(refs.replace(dev,main),plan()));
});

function fixture(start = 'scheduling-turso-v1') {
  let state = start, calls = 0;
  return { read: async (host,token,sql) => sql.includes('sqlite_schema') ? '3' : host.includes('appview') ? 'appview-turso-v3' : state,
    initialize: () => { calls++; state=schema; }, calls: () => calls };
}

test('rechecks both protected heads before changing either store and verifies the resulting schema', async () => {
  const f=fixture();
  await assert.rejects(migrateAndVerify(env,plan(),f.read,() => {throw new Error('Branch changed');},f.initialize));
  assert.equal(f.calls(),0);
  await migrateAndVerify(env,plan(),f.read,() => {},f.initialize);
  assert.equal(f.calls(),1);
  await migrateAndVerify(env,plan(),f.read,() => {},f.initialize);
  assert.equal(f.calls(),1);
  const drift=fixture('unexpected');
  await assert.rejects(migrateAndVerify(env,plan(),drift.read,() => {},drift.initialize));
  assert.equal(drift.calls(),0);
  const broken=fixture();
  await assert.rejects(migrateAndVerify(env,plan(),broken.read,() => {},() => {}));
  const absentIndexes=async (...args) => args[2].includes('sqlite_schema') ? '0' : f.read(...args);
  await assert.rejects(migrateAndVerify(env,plan(),absentIndexes,() => {},f.initialize));
});
