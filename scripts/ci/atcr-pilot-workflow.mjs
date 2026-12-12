import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { runPilot, pilotContext, pilotEnvironment } from './atcr-pilot.mjs';
import { deploymentContext, assertCurrentBranch, waitForVerification } from './tangled-deploy.mjs';
import { stageRegistry } from './stage-atcr-vcr.mjs';
import { stagePilot } from './stage-atcr-vercel-pilot.mjs';
import { containerInputChanges, readContainerArtifact } from './container-artifact.mjs';
import { pinContainerArtifact } from './pin-container-artifact.mjs';

// Every Development push runs this workflow. It does nothing when the pinned
// image already matches the image inputs; otherwise it publishes, stages and
// pins a new image, and the pin commit's own push performs the deployment.
export async function pilotWorkflow({ environment = process.env, cwd = process.cwd(),
  execute = (tool, args, options) => execFileSync(tool, args, { cwd, encoding: 'utf8', timeout: 600_000, stdio: ['ignore', 'pipe', 'pipe'], ...options }),
  wait = waitForVerification, publish = runPilot,
  mirror = stageRegistry, stage = stagePilot, pin = pinContainerArtifact,
  readArtifact = readContainerArtifact,
  record = () => {},
  allowSelfManual = false, prepareWhileVerifying = false,
} = {}) {
  pilotContext(environment);
  const context = deploymentContext(environment, { allowPush: true, allowSelfManual });
  if (environment.TANGLED_INPUT_STAGE_CONTAINER && environment.TANGLED_INPUT_STAGE_CONTAINER !== 'true') throw new Error('STAGE_CONTAINER must be true or omitted.');
  if (context.topology !== 'consolidated') throw new Error('Pilot requires the existing consolidated Services topology.');
  const clean = pilotEnvironment(environment, '/tmp/social-wire-unused-docker-config');
  // Git/rendering never receive the registry password or platform credentials.
  delete clean.DOCKER_CONFIG;
  const readGit = args => execute('git', args, { env: clean }).trim();
  const remote = readGit(['remote', 'get-url', 'origin']);
  if (!['git@tangled.org:samclemente.me/the-social-wire', 'https://tangled.org/samclemente.me/the-social-wire',
    'https://knot.samclemente.me/did:plc:xghnhpt5boypce72rghkjuzn', 'ssh://git@knot.samclemente.me/did:plc:xghnhpt5boypce72rghkjuzn', 'https://knot.samclemente.me/samclemente.me/the-social-wire', 'https://knot.samclemente.me/repo/6zi47dofq7spv7umyd6tyaqubq'].includes(remote)) throw new Error('Pilot requires canonical Tangled origin.');
  assertCurrentBranch(context, readGit);
  const pinned = readArtifact(cwd);
  if (pinned) {
    try { readGit(['rev-parse', '--verify', `${pinned.source.commit}^{commit}`]); }
    catch { readGit(['fetch', '--no-tags', 'origin', pinned.source.commit]); }
    if (!containerInputChanges(pinned.source.commit, context.sha, readGit)) return { skipped: true, commit: context.sha, pinnedSource: pinned.source.commit,
      reason: 'The pinned container image already matches these image inputs.' };
  }
  // A push pilot shares its pipeline with the verification workflows.
  const verifyBeforePublication = async () => {
    await (context.kind === 'push' ? wait(context) : wait(context, { attempts: 1, intervalMS: 0 }));
    assertCurrentBranch(context, readGit);
  };
  if (!prepareWhileVerifying) await verifyBeforePublication();
  const receipt = await publish({ cwd, environment,
    ...(prepareWhileVerifying ? { beforePublication: verifyBeforePublication } : {}),
  });
  record('atcr-accepted', receipt);
  assertCurrentBranch(context, readGit);
  if (context.kind === 'manual' && environment.TANGLED_INPUT_STAGE_CONTAINER !== 'true') {
    return { ...receipt, staging: { platformImportVerified: false }, rollout: 'published-without-staging' };
  }
  const mirrored = mirror(receipt, { cwd, environment });
  record('vcr-staged', mirrored);
  const staged = await stage(mirrored, { cwd, environment });
  record('development-staged', staged);
  assertCurrentBranch(context, readGit);
  const pinnedResult = pin(staged, { cwd, environment });
  return { ...staged, pin: pinnedResult.pinCommit, rollout: 'pinned-pending-deployment' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  pilotWorkflow({ record: (step, receipt) => console.log(`ATCR_PILOT_CHECKPOINT ${JSON.stringify({ step, ...receipt })}`) }).then(receipt => console.log(`ATCR_PILOT_RECEIPT ${JSON.stringify(receipt)}`))
    .catch(error => { console.error(`ATCR pilot failed: ${error.message} No alias handover performed.`); process.exitCode = 1; });
}
