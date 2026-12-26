import { verifyRun } from './github-runs.mjs';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertCurrentBranch, command, deploymentArguments, deploymentContext, waitForVerification } from './tangled-deploy.mjs';
import { verifyCheckout } from './tangled-verify.mjs';
import { uniqueDeploymentURL, verifyProject } from './initialize-development-schema.mjs';
import { team, project, repo, requestSchemaSchedule, verifySchedule } from './initialize-space-schema.mjs';
import { schema } from './production-schema-build.mjs';

const workflow = 'initialize-production-schema.yml';
const sha = /^[a-f0-9]{40}$/;
const pipelineID = /^[A-Za-z0-9._~-]{1,128}$/;
const spindle = 'https://spindle.tangled.network';

export function productionTaskContext(env) {
  const context = deploymentContext(env);
  if (context.branch !== 'main' || context.target !== 'production' || context.repo !== repo || (!context.github && context.spindle !== spindle) ||
    context.topology !== 'consolidated' || env.CI !== 'true' || env.TANGLED_SCHEMA_TASK_WORKFLOW !== workflow ||
    env.VERCEL_WEB_PROJECT_ID !== project || env.VERCEL_ORG_ID !== team || !env.VERCEL_WEB_TOKEN ||
    !sha.test(env.TANGLED_INPUT_DEVELOPMENT_REVISION ?? '') || !pipelineID.test(env.TANGLED_INPUT_DEVELOPMENT_VERIFICATION_PIPELINE_ID ?? '') ||
    env.TANGLED_INPUT_CONFIRM_SCHEMA !== schema) throw new Error('Production migration requires the canonical manual workflow and verified Development revision.');
  return context;
}

export function taskConfig() {
  return { framework: null, buildCommand: 'node production-schema-build.mjs', installCommand: 'true', outputDirectory: 'public' };
}

export function verifyTaskPipeline(p, c) {
  const item = p?.workflows?.find(w => w.id === workflow);
  if (p?.id !== c.pipeline || p.repo !== repo || p.commit !== c.sha || p.trigger?.$type !== 'org.tangled.ci.trigger.manual' ||
    p.trigger.repo !== repo || p.trigger.ref !== 'refs/heads/main' || p.trigger.commit !== c.sha || p.workflows.length !== 1 ||
    item?.status !== 'running' || item.definition?.id !== workflow || item.definition.source?.$type !== 'org.tangled.ci.defs#fileSource' ||
    item.definition.source.repo !== repo || item.definition.source.commit !== c.sha || item.definition.source.path !== `.tangled/workflows/${workflow}`)
    throw new Error('Production migration workflow identity did not match.');
}

export async function initializeProduction(cwd = process.cwd(), env = process.env) {
  const context = productionTaskContext(env);
  const development = { ...context, branch: 'dev', sha: env.TANGLED_INPUT_DEVELOPMENT_REVISION,
    verificationPipeline: env.TANGLED_INPUT_DEVELOPMENT_VERIFICATION_PIPELINE_ID };
  const clean = Object.fromEntries(['PATH','HOME','TMPDIR','SSH_AUTH_SOCK'].filter(k => env[k]).map(k => [k,env[k]]));
  const readGit = args => command('git', args, { cwd, environment: clean, capture: true });
  const checked = verifyCheckout(context.sha, {cwd, readGit});
  if (!['https://github.com/CountableNewt/the-social-wire', 'https://github.com/CountableNewt/the-social-wire.git', 'git@tangled.org:samclemente.me/the-social-wire','https://tangled.org/samclemente.me/the-social-wire',`https://knot1.tangled.sh/${repo}`, `ssh://git@knot1.tangled.sh/${repo}`, 'https://knot1.tangled.sh/samclemente.me/the-social-wire', 'https://knot1.tangled.sh/repo/rkbun7berbohe6huwmh2hxurqe'].includes(readGit(['remote','get-url','origin']))) throw new Error('Canonical repository required.');
  const checkBranches = () => { assertCurrentBranch(context, readGit); assertCurrentBranch(development, readGit); };
  checkBranches();
  readGit(['fetch','--no-tags','origin',development.sha]);
  if (readGit(['rev-parse',`${development.sha}^{tree}`]) !== checked.tree) throw new Error('Development and Production trees differ.');
  await Promise.all([context, development].map(c => waitForVerification(c, {attempts: 1})));
  if (context.github) await verifyRun(context.pipeline, workflow, context.branch, context.sha, { running: true });
  else {
    const url = new URL('/xrpc/org.tangled.ci.getPipeline', spindle);
    url.search = new URLSearchParams({repo,pipeline:context.pipeline}).toString();
    const response = await fetch(url, {redirect:'error', signal:AbortSignal.timeout(15_000)});
    if (!response.ok) throw new Error('Cannot verify current manual workflow.');
    verifyTaskPipeline(await response.json(), context);
  }
  const archive = mkdtempSync(join(tmpdir(),'tsw-prod-schema-'));
  const provider = { ...clean, VERCEL_ORG_ID: team, VERCEL_PROJECT_ID: project, VERCEL_TOKEN: env.VERCEL_WEB_TOKEN };
  const cli = args => command('vercel', args, {cwd: archive, environment: provider, capture: true});
  try {
    verifyProject(JSON.parse(cli(['api',`/v9/projects/${project}?teamId=${team}`,'--method','GET'])));
    command('docker',['run','--rm','--platform','linux/amd64','--mount',`type=bind,src=${cwd},dst=/src,readonly`,'--mount',`type=bind,src=${archive},dst=/out`,
      '-w','/src/services/appview','-e','CGO_ENABLED=0','golang:1.27-bookworm','go','build','-buildvcs=false','-mod=readonly','-trimpath','-ldflags=-s -w','-o','/out/AppView','./cmd/appview'],{cwd,environment:clean});
    const plan = {main:context.sha, dev:development.sha, tree:checked.tree, pipeline:context.pipeline, expires:Date.now()+15*60_000,
      binary:createHash('sha256').update(readFileSync(join(archive,'AppView'))).digest('hex')};
    copyFileSync(join(cwd,'scripts/ci/production-schema-build.mjs'),join(archive,'production-schema-build.mjs'));
    const write = (name,object) => writeFileSync(join(archive,name),JSON.stringify(object),{flag:'wx',mode:0o600});
    mkdirSync(join(archive,'.vercel'));
    write('.vercel/project.json',{orgId:team,projectId:project});
    write('schema-plan.json',plan);
    write('vercel.json',taskConfig());
    // The operator stops the Production dispatcher and drains in-flight jobs before dispatching.
    // Production uses the environment-wide schedule scope, independent of creator.
    verifySchedule(await requestSchemaSchedule('inspect', context, 'production', {token:env.VERCEL_WEB_TOKEN}), context, true);
    checkBranches();
    const args = deploymentArguments(context,{project});
    for (const [k,v] of Object.entries({RUNTIME_MODE:'serverless',DATABASE_BACKEND:'turso',JOBS_RUNNER_MODE:'external',
      SCHEDULING_PUBLIC_ORIGIN:'https://api.thesocialwire.app',SOCIAL_DRAFT_STORAGE_BACKEND:'vercel-blob'})) args.push('--build-env',`${k}=${v}`);
    const target = uniqueDeploymentURL(cli([...args,'--force','--meta','schemaTask=production-calendar-mirrors']));
    const dep = JSON.parse(cli(['api',`/v13/deployments/${new URL(target).hostname}?teamId=${team}`,'--method','GET']));
    if (dep.projectId !== project || (dep.teamId ?? dep.ownerId) !== team || dep.target !== 'production' || dep.readyState !== 'READY' ||
      dep.meta?.schemaTask !== 'production-calendar-mirrors' || dep.meta?.tangledCommitSha !== plan.main || dep.meta?.tangledPipelineId !== plan.pipeline ||
      !Array.isArray(dep.alias) || dep.alias.length !== 0) throw new Error('Schema deployment isolation or identity verification failed.');
    const receipt = JSON.parse(cli(['curl','/schema-receipt.json','--deployment',target,'--','--fail','--silent','--max-time','20']));
    if (receipt.main !== plan.main || receipt.dev !== plan.dev || receipt.tree !== plan.tree || receipt.pipeline !== plan.pipeline || receipt.schema !== schema || receipt.verified !== true)
      throw new Error('Build receipt did not confirm the exact Production schema.');
    return {...receipt,deploymentId:dep.id};
  } finally { rmSync(archive,{recursive:true,force:true}); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log('PRODUCTION_SCHEMA_RECEIPT',JSON.stringify(await initializeProduction())); }
  catch (error) { console.error(error.message); process.exitCode=1; }
}
