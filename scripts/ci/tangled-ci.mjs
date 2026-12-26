import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectChangedSections } from './tangled-changes.mjs';
import { verificationCommands, verificationEnvironment, verifyCheckout, verifyProductionParity } from './tangled-verify.mjs';
import { webStaticVerificationCommand, webVerificationCommand } from './verify-runtime-images.mjs';
import {
  assertCurrentBranch,
  deploy as runDeploy,
  deploymentContext,
  fetchPipeline,
  findPushVerificationPipeline,
  unifiedWorkflow,
  verificationShards,
  releaseWorkflow,
  waitForVerification,
  verifyWorkflowProvenance,
} from './tangled-deploy.mjs';
import { containerInputChanges, readContainerArtifact } from './container-artifact.mjs';
import { pilotWorkflow } from './atcr-pilot-workflow.mjs';
import { stagePilot } from './stage-atcr-vercel-pilot.mjs';
import { migrateReleaseSchema } from './release-schema.mjs';

const shaPattern = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;
const pipelineIdPattern = /^[A-Za-z0-9._~-]{1,128}$/;
const pinnedVercelVersion = '65.16.0';
const waitMs = ms => new Promise(done => setTimeout(done, ms));
const dockerAvailable = environment => environment?.TANGLED_DOCKER_AVAILABLE !== 'false';

export function planPath(environment = process.env) {
  const pipelineId = environment.TANGLED_PIPELINE_ID;
  if (!pipelineIdPattern.test(pipelineId ?? '')) throw new Error('A valid TANGLED_PIPELINE_ID is required.');
  // Spindle steps share the runner home but receive separate temporary directories.
  return join(environment.HOME || homedir(), '.local/state/social-wire/ci', `plan-${pipelineId}.json`);
}

function writePlan(path, plan) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify(plan, null, 2)}\n`, { mode: 0o600 });
}

export function readPlan(path, { commit, tree, pipeline } = {}) {
  let info;
  try { info = lstatSync(path); } catch { throw new Error('CI change plan is missing; run the detect step first.'); }
  if (!info.isFile() || info.size > 256 * 1024) throw new Error('CI change plan must be a bounded regular file.');
  const plan = JSON.parse(readFileSync(path, 'utf8'));
  if (plan?.version !== 1) throw new Error('Unsupported CI change plan version.');
  if (commit && plan.commit !== commit) throw new Error('CI change plan commit differs from checked-out revision.');
  if (tree && plan.tree !== tree) throw new Error('CI change plan tree differs from checked-out revision.');
  if (pipeline && plan.pipeline !== pipeline) throw new Error('CI change plan pipeline differs from current pipeline.');
  return plan;
}

export async function retryOperation(operation, { attempts = 3, baseDelayMS = 1000, sleep = waitMs } = {}) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await operation(attempt);
    } catch (error) {
      lastError = error;
      if (attempt + 1 < attempts && baseDelayMS > 0) await sleep(baseDelayMS * (attempt + 1));
    }
  }
  throw lastError;
}

function defaultExecute(tool, args, { cwd, env, capture = false, timeout = 60 * 60 * 1000 } = {}) {
  const output = execFileSync(tool, args, {
    cwd,
    env,
    encoding: 'utf8',
    timeout,
    maxBuffer: 8 * 1024 * 1024,
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
  return capture ? output.trim() : '';
}

function createGitHelpers(cwd, cleanEnv, execute, retryOptions) {
  const readGit = args => execute('git', args, { cwd, env: cleanEnv, capture: true, timeout: 60_000 });
  const runGit = args => execute('git', args, { cwd, env: cleanEnv, capture: false, timeout: 5 * 60 * 1000 });
  const fetchGit = args => retryOperation(() => runGit(['fetch', ...args]), retryOptions);
  const lsRemoteGit = args => retryOperation(() => readGit(['ls-remote', ...args]), retryOptions);
  return { readGit, runGit, fetchGit, lsRemoteGit };
}

function hasCommit(readGit, sha) {
  try {
    readGit(['rev-parse', '--verify', `${sha}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

function isAncestor(readGit, ancestor, descendant) {
  try {
    readGit(['merge-base', '--is-ancestor', ancestor, descendant]);
    return true;
  } catch {
    return false;
  }
}

async function ensureCommitAvailable(sha, { readGit, fetchGit }) {
  if (hasCommit(readGit, sha)) return true;
  try {
    await fetchGit(['--no-tags', 'origin', sha]);
    if (hasCommit(readGit, sha)) return true;
  } catch {}
  try {
    if (readGit(['rev-parse', '--is-shallow-repository']) === 'true') {
      await fetchGit(['--unshallow', '--no-tags', 'origin']);
    }
    return hasCommit(readGit, sha);
  } catch {
    return false;
  }
}

export async function detect({
  cwd = process.cwd(),
  environment = process.env,
  execute = defaultExecute,
  checkout = expected => verifyCheckout(expected, { cwd }),
  fetchSpindle = fetchPipeline,
  workflowId = unifiedWorkflow,
  parity = verifyProductionParity,
  retryOptions = { attempts: 3, baseDelayMS: 1000 },
  readArtifact = readContainerArtifact,
  pushVerificationPipeline,
} = {}) {
  const before = checkout(environment.TANGLED_SHA);
  const kind = environment.TANGLED_PIPELINE_KIND;
  if (!['push', 'pull_request', 'manual'].includes(kind)) throw new Error(`Unsupported pipeline kind: ${kind ?? 'missing'}.`);
  const pipelineId = environment.TANGLED_PIPELINE_ID;
  if (!pipelineIdPattern.test(pipelineId ?? '')) throw new Error('A valid TANGLED_PIPELINE_ID is required.');
  const branch = kind === 'pull_request' ? environment.TANGLED_PR_TARGET_BRANCH : environment.TANGLED_REF_NAME;
  if (!['main', 'dev'].includes(branch)) throw new Error('Tangled CI requires a main or dev branch target.');

  const cleanEnv = verificationEnvironment(environment);
  const { readGit, fetchGit } = createGitHelpers(cwd, cleanEnv, execute, retryOptions);
  const runClean = (tool, args) => execute(tool, args, { cwd, env: cleanEnv, capture: false });

  let base = null;
  let trigger = null;
  let forceMatchAll = false;

  if (kind === 'pull_request') {
    if (readGit(['rev-parse', '--is-shallow-repository']) === 'true') {
      await fetchGit(['--unshallow', '--no-tags', 'origin']);
    }
    await fetchGit(['--no-tags', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`]);
    if (branch === 'main') parity(environment, cwd, runClean, { readGit });
    try {
      base = readGit(['merge-base', 'HEAD', `refs/remotes/origin/${branch}`]);
    } catch {
      forceMatchAll = true;
    }
  } else if (kind === 'push') {
    const context = deploymentContext(environment, { allowPush: true });
    const pipeline = await fetchSpindle(context, { retries: 2 });
    const verified = verifyWorkflowProvenance(pipeline, context, workflowId);
    trigger = verified.trigger;
    // A shallow checkout treats HEAD as a root even after fetching its previous
    // tip by SHA, which would otherwise turn pin-only pushes into full builds.
    if (readGit(['rev-parse', '--is-shallow-repository']) === 'true') {
      await fetchGit(['--unshallow', '--no-tags', 'origin', `refs/heads/${branch}`]);
    }
    const oldSha = trigger?.oldSha;
    const validOldSha = typeof oldSha === 'string' && shaPattern.test(oldSha) &&
      oldSha.length === before.commit.length && !/^0+$/.test(oldSha) && oldSha !== before.commit;

    if (branch === 'main') {
      if (!validOldSha) throw new Error('Protected main push requires a valid, distinct previous commit.');
      await ensureCommitAvailable(oldSha, { readGit, fetchGit });
      parity(environment, cwd, runClean, { readGit, pushBase: oldSha });
      base = oldSha;
    } else if (validOldSha) {
      const available = await ensureCommitAvailable(oldSha, { readGit, fetchGit });
      if (available && isAncestor(readGit, oldSha, before.commit)) {
        base = oldSha;
      } else {
        forceMatchAll = true;
      }
    } else {
      forceMatchAll = true;
    }
  } else {
    // Manual runs verify everything and validate provenance on protected branches.
    const context = deploymentContext(environment, { allowPush: true, allowSelfManual: true });
    const pipeline = await fetchSpindle(context, { retries: 2 });
    const verified = verifyWorkflowProvenance(pipeline, context, workflowId);
    trigger = verified.trigger;
    if (branch === 'main' && pushVerificationPipeline) {
      // A manual release of a verified push inherits that push's patch-parity base.
      const push = await fetchSpindle({ ...context, verificationPipeline: pushVerificationPipeline }, { retries: 2 });
      const pushTrigger = push?.trigger;
      const pushBase = pushTrigger?.oldSha;
      if (push?.id !== pushVerificationPipeline || push.repo !== context.repo || push.commit !== before.commit ||
        pushTrigger?.$type !== 'org.tangled.event.push' || pushTrigger.repo !== context.repo || pushTrigger.ref !== 'refs/heads/main' ||
        pushTrigger.newSha !== before.commit || typeof pushBase !== 'string' || !shaPattern.test(pushBase) ||
        pushBase.length !== before.commit.length || /^0+$/.test(pushBase) || pushBase === before.commit) {
        throw new Error('Manual Production release requires the protected push verification of this exact revision.');
      }
      await ensureCommitAvailable(pushBase, { readGit, fetchGit });
      parity(environment, cwd, runClean, { readGit, pushBase });
    } else if (branch === 'main') {
      parity(environment, cwd, runClean, { readGit, requireDevelopmentAncestry: true });
    }
    forceMatchAll = true;
  }

  const detected = detectChangedSections({
    cwd,
    base,
    head: before.commit,
    matchAll: forceMatchAll,
    readGit,
  });

  if (!dockerAvailable(environment) && detected.sections.web) {
    detected.sections.appviewImage = true;
    if (!detected.verificationSteps.includes('appviewImage')) {
      detected.verificationSteps.push('appviewImage');
    }
  }

  let containerPinOutdated = false;
  if (branch === 'dev' && (kind === 'push' || kind === 'manual') && environment.TANGLED_VERCEL_TOPOLOGY === 'consolidated' && dockerAvailable(environment)) {
    const artifact = readArtifact(cwd, environment.TANGLED_INPUT_CONTAINER_ARTIFACT);
    if (!artifact) {
      containerPinOutdated = true;
    } else {
      const available = await ensureCommitAvailable(artifact.source.commit, { readGit, fetchGit });
      containerPinOutdated = !available || Boolean(containerInputChanges(artifact.source.commit, before.commit, readGit));
    }
    if (containerPinOutdated) detected.sections.deployable = true;
  }

  const after = checkout(environment.TANGLED_SHA);
  if (before.commit !== after.commit || before.tree !== after.tree) throw new Error('Source changed during change detection.');

  const plan = {
    version: 1,
    kind,
    branch,
    pipeline: pipelineId,
    commit: after.commit,
    tree: after.tree,
    base,
    trigger,
    matchAll: detected.matchAll,
    files: detected.files,
    sections: detected.sections,
    verificationSteps: detected.verificationSteps,
    containerPinOutdated,
    verified: false,
  };

  writePlan(planPath(environment), plan);
  return plan;
}

export function ciTestFiles(cwd) {
  const directory = join(cwd, 'scripts/ci');
  return readdirSync(directory)
    .filter(name => name.endsWith('.test.mjs'))
    .sort()
    .map(name => join('scripts/ci', name));
}

export function sectionCommands(section, cwd, { hasNodeModules = existsSync(join(cwd, 'node_modules')), environment = {} } = {}) {
  switch (section) {
    case 'ci':
      return [[process.execPath, ['--test', ...ciTestFiles(cwd)]]];
    case 'docs':
      return [
        [process.execPath, ['--test', 'scripts/ci/check-public-docs.test.mjs']],
        [process.execPath, ['scripts/ci/check-public-docs.mjs']],
      ];
    case 'contracts':
      return [
        ...(hasNodeModules ? [] : [['bun', ['install', '--frozen-lockfile']]]),
        ['bun', ['--cwd', 'packages/lexicons', 'test']],
        ['bun', ['--cwd', 'packages/spec', 'test', '--timeout', '30000']],
      ];
    case 'go':
      return verificationCommands('go', cwd, environment);
    case 'appviewImage':
      return dockerAvailable(environment)
        ? verificationCommands('appview-image', cwd, environment)
        : [
          ...(hasNodeModules ? [] : [['bun', ['install', '--frozen-lockfile']]]),
          ['env', ['NEXT_PUBLIC_APP_ENV=test', 'bash', '-euc', 'bun --cwd packages/read-state build && node scripts/ci/run-web-coverage-batched.mjs --shard=1/2']],
        ];
    case 'web':
      return [
        ...(hasNodeModules ? [] : [['bun', ['install', '--frozen-lockfile']]]),
        ['env', ['NEXT_PUBLIC_APP_ENV=test', 'bash', '-euc',
          dockerAvailable(environment)
            ? webVerificationCommand()
            : `${webStaticVerificationCommand()} && bun --cwd packages/read-state typecheck && bun --cwd packages/read-state build && bun --cwd packages/read-state test && bun --cwd packages/lexicons test && (cd packages/spec && bun test --timeout 30000)`]],
      ];
    case 'webImage':
      return dockerAvailable(environment)
        ? verificationCommands('web-image', cwd, environment)
        : [
          ...(hasNodeModules ? [] : [['bun', ['install', '--frozen-lockfile']]]),
          ['env', ['NEXT_PUBLIC_APP_ENV=test', 'bash', '-euc', 'bun --cwd packages/read-state build && node scripts/ci/run-web-coverage-batched.mjs --shard=2/2']],
        ];
    default:
      throw new Error(`Unknown verification section: ${section}`);
  }
}

export function runTests({
  cwd = process.cwd(),
  environment = process.env,
  execute = defaultExecute,
  checkout = expected => verifyCheckout(expected, { cwd }),
  commandsForSection = section => sectionCommands(section, cwd, { environment }),
  selectedSections,
  now = Date.now,
} = {}) {
  const before = checkout(environment.TANGLED_SHA);
  const path = planPath(environment);
  const plan = readPlan(path, {
    commit: before.commit,
    tree: before.tree,
    pipeline: environment.TANGLED_PIPELINE_ID,
  });

  // Python contract tests import repository modules. Keep generated bytecode out of the immutable checkout.
  const cleanEnv = { ...verificationEnvironment(environment), PYTHONDONTWRITEBYTECODE: '1' };
  const durations = {};

  const steps = plan.verificationSteps.filter(section => !selectedSections || selectedSections.includes(section));
  for (const section of steps) {
    const started = now();
    console.log(`=== Verifying section: ${section} ===`);
    for (const [tool, args] of commandsForSection(section)) {
      execute(tool, args, { cwd, env: cleanEnv, capture: false });
    }
    durations[section] = Math.round((now() - started) / 100) / 10;
  }

  const after = checkout(environment.TANGLED_SHA);
  if (before.commit !== after.commit || before.tree !== after.tree) throw new Error('Source changed during verification.');

  const updated = { ...plan, verified: steps.length === plan.verificationSteps.length, durations };
  writePlan(path, updated);
  return {
    version: 1,
    target: 'ci',
    commit: after.commit,
    tree: after.tree,
    sections: steps,
    durations,
  };
}

export function ensurePinnedVercelCli({
  home = process.env.HOME || homedir(),
  environment = process.env,
  execute = defaultExecute,
} = {}) {
  const cleanEnv = verificationEnvironment(environment);
  const prefix = join(home, '.local');
  const binDir = join(home, '.local/share/social-wire-vercel/bin');
  const wrapper = join(binDir, 'vercel');
  const jsEntrypoint = join(prefix, 'lib/node_modules/vercel/node_modules/@vercel/cli-support/dist/vc.js');

  if (!existsSync(jsEntrypoint)) {
    execute('npm', ['install', '--global', '--prefix', prefix, `vercel@${pinnedVercelVersion}`], {
      env: cleanEnv,
      capture: false,
      timeout: 10 * 60 * 1000,
    });
  }
  mkdirSync(binDir, { recursive: true });
  writeFileSync(wrapper, `#!/bin/sh\nexec node "${jsEntrypoint}" "$@"\n`, { mode: 0o755 });
  chmodSync(wrapper, 0o755);
  execute(wrapper, ['--version'], { env: cleanEnv, capture: false, timeout: 60_000 });
  return binDir;
}

export async function runDeployment({
  cwd = process.cwd(),
  environment = process.env,
  execute = defaultExecute,
  checkout = expected => verifyCheckout(expected, { cwd }),
  installVercel = ensurePinnedVercelCli,
  deployRelease = runDeploy,
  runContainerPilot = pilotWorkflow,
  hostedShards = false,
  stageContainerPilot = stagePilot,
  readArtifact = readContainerArtifact,
  retryOptions = { attempts: 3, baseDelayMS: 1000 },
  migrateSchema = migrateReleaseSchema,
  waitVerified = waitForVerification,
} = {}) {
  if (environment.TANGLED_PIPELINE_KIND === 'pull_request') {
    return { version: 1, skipped: true, reason: 'Pull request checks passed; skipping Vercel deployment.' };
  }
  if (environment.TANGLED_PIPELINE_KIND === 'manual' && environment.TANGLED_INPUT_SKIP_DEPLOY === 'true') {
    return { version: 1, skipped: true, reason: 'Manual verification completed with SKIP_DEPLOY=true.' };
  }

  const before = checkout(environment.TANGLED_SHA);
  const plan = readPlan(planPath(environment), {
    commit: before.commit,
    tree: before.tree,
    pipeline: environment.TANGLED_PIPELINE_ID,
  });
  if (!hostedShards && plan.verified !== true) throw new Error('Deployment blocked: verification step has not completed for this exact revision.');
  if (hostedShards && plan.kind !== 'push' && plan.kind !== 'manual') throw new Error('Sharded release requires a protected push or manual release.');
  // Manual releases verify a separate push pipeline; a self-verified manual run has no shard receipts.
  if (hostedShards && plan.kind === 'manual' && !environment.TANGLED_INPUT_VERIFICATION_PIPELINE_ID) throw new Error('Manual release requires its push verification pipeline.');
  if (plan.branch !== environment.TANGLED_REF_NAME) throw new Error('Deployment plan branch differs from current ref.');

  const context = deploymentContext(environment, { allowPush: true, allowSelfManual: true });
  const cleanEnv = verificationEnvironment(environment);
  const { readGit, fetchGit, lsRemoteGit } = createGitHelpers(cwd, cleanEnv, execute, retryOptions);

  const remoteCheck = await lsRemoteGit(['--exit-code', 'origin', `refs/heads/${context.branch}`]);
  assertCurrentBranch(context, () => remoteCheck);

  let needsContainerPilot = false;
  if (context.branch === 'dev' && context.topology === 'consolidated' && dockerAvailable(environment)) {
    const artifact = readArtifact(cwd, environment.TANGLED_INPUT_CONTAINER_ARTIFACT);
    if (!artifact) {
      needsContainerPilot = true;
    } else {
      const available = await ensureCommitAvailable(artifact.source.commit, { readGit, fetchGit });
      needsContainerPilot = !available || Boolean(containerInputChanges(artifact.source.commit, context.sha, readGit));
    }
  }

  if (!plan.sections?.deployable && !needsContainerPilot && context.kind !== 'manual') {
    return {
      version: 1,
      commit: context.sha,
      branch: context.branch,
      pipeline: context.pipeline,
      skipped: true,
      reason: 'Verification passed; no deployable Web, AppView, or Vercel configuration changes detected.',
    };
  }

  const vercelBinDir = installVercel({ home: environment.HOME || homedir(), environment, execute });
  const withVercelPath = {
    ...environment,
    PATH: `${vercelBinDir}${delimiter}${environment.PATH ?? ''}`,
  };

  // Protected pushes migrate their environment before the new release serves,
  // and only after every verification shard passed for this exact revision.
  // Passing this through `wait` lets local image/Vercel builds overlap with
  // sibling verification shards while keeping remote schema migration and
  // deployment strictly gated on verified shards.
  const shouldMigrateOnPush = hostedShards && (context.kind === 'push' || context.kind === 'manual') && context.topology === 'consolidated';
  let verifiedAndMigrated;
  const ensureVerifiedAndMigrated = async targetContext => {
    if (!verifiedAndMigrated) {
      verifiedAndMigrated = (async () => {
        const result = await waitVerified(targetContext);
        const schemaReceipt = await migrateSchema({ context: targetContext, cwd, environment: withVercelPath });
        console.log(`CI_SCHEMA_RECEIPT ${JSON.stringify(schemaReceipt)}`);
        return result;
      })();
    }
    return verifiedAndMigrated;
  };

  if (needsContainerPilot) {
    const pilotEnv = context.kind === 'manual'
      ? { ...withVercelPath, TANGLED_INPUT_STAGE_CONTAINER: 'true' }
      : withVercelPath;
    const verifiedWait = shouldMigrateOnPush
      ? ensureVerifiedAndMigrated
      : hostedShards ? waitVerified : async () => ({ complete: true, trigger: plan.trigger });
    const receipt = await runContainerPilot({
      cwd,
      environment: pilotEnv,
      allowSelfManual: true,
      wait: verifiedWait,
      prepareWhileVerifying: hostedShards,
      stage: (mirrored, options) => stageContainerPilot(mirrored, {
        ...options,
        allowSelfManual: true,
        wait: verifiedWait,
      }),
      record: (step, checkpoint) => console.log(`ATCR_PILOT_CHECKPOINT ${JSON.stringify({ step, ...checkpoint })}`),
    });
    return { version: 1, mode: 'container-pilot', ...receipt };
  }

  // Standard consolidated release never receives the release SSH pinning key.
  const deployEnv = { ...withVercelPath };
  delete deployEnv.RELEASE_GIT_SSH_KEY;
  if (!hostedShards && context.kind === 'push' && context.topology === 'consolidated') {
    const schemaReceipt = await migrateSchema({ context, cwd, environment: deployEnv });
    console.log(`CI_SCHEMA_RECEIPT ${JSON.stringify(schemaReceipt)}`);
  }
  return deployRelease({
    cwd,
    environment: deployEnv,
    verifiedLocally: !hostedShards,
    verifiedTrigger: plan.trigger,
    ...(shouldMigrateOnPush ? { wait: ensureVerifiedAndMigrated } : {}),
  });
}

export async function main(args = process.argv.slice(2), environment = process.env) {
  const [subcommand, workflowId] = args;
  if (args.length === 2 && subcommand === 'shard' && verificationShards.has(workflowId)) {
    const plan = await detect({ environment, workflowId });
    const selectedSections = plan.kind === 'manual' && workflowId === unifiedWorkflow
      ? undefined : verificationShards.get(workflowId);
    const receipt = runTests({ environment, selectedSections });
    console.log(`CI_VERIFICATION_RECEIPT ${JSON.stringify({ ...receipt, workflowId })}`);
    return;
  }
  if (args.length === 1 && subcommand === 'release') {
    // A manual release runs after its push shards and verifies that push pipeline.
    const releaseEnvironment = environment.TANGLED_PIPELINE_KIND === 'manual' && !environment.TANGLED_INPUT_VERIFICATION_PIPELINE_ID
      ? { ...environment, TANGLED_INPUT_VERIFICATION_PIPELINE_ID: await findPushVerificationPipeline(environment) }
      : environment;
    await detect({
      environment,
      workflowId: releaseWorkflow,
      pushVerificationPipeline: environment.TANGLED_PIPELINE_KIND === 'manual' ? releaseEnvironment.TANGLED_INPUT_VERIFICATION_PIPELINE_ID : undefined,
    });
    const receipt = await runDeployment({ environment: releaseEnvironment, hostedShards: true });
    console.log(`CI_DEPLOYMENT_RECEIPT ${JSON.stringify(receipt)}`);
    return;
  }
  if (args.length !== 1 || !['detect', 'test', 'deploy'].includes(subcommand)) {
    throw new Error('Usage: tangled-ci.mjs <detect|test|deploy>');
  }
  if (subcommand === 'detect') {
    const plan = await detect({ environment });
    console.log(`CI_CHANGE_PLAN ${JSON.stringify({
      version: plan.version,
      kind: plan.kind,
      branch: plan.branch,
      commit: plan.commit,
      base: plan.base,
      matchAll: plan.matchAll,
      changedFiles: plan.files.length,
      verificationSteps: plan.verificationSteps,
      deployable: plan.sections.deployable,
      containerPinOutdated: plan.containerPinOutdated,
    })}`);
    return;
  }
  if (subcommand === 'test') {
    const receipt = runTests({ environment });
    console.log(`CI_VERIFICATION_RECEIPT ${JSON.stringify(receipt)}`);
    return;
  }
  const receipt = await runDeployment({ environment });
  console.log(`CI_DEPLOYMENT_RECEIPT ${JSON.stringify(receipt)}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(`Tangled CI failed: ${error.message}`);
    process.exitCode = 1;
  });
}
