import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { runPilot, pilotContext, pilotEnvironment } from './atcr-pilot.mjs';
import { deploymentContext, assertCurrentBranch, waitForVerification } from './tangled-deploy.mjs';
import { stageRegistry } from './stage-atcr-vcr.mjs';
import { stagePilot } from './stage-atcr-vercel-pilot.mjs';

export async function pilotWorkflow({ environment = process.env, cwd = process.cwd(),
  execute = (tool, args, options) => execFileSync(tool, args, { cwd, encoding: 'utf8', timeout: 600_000, stdio: ['ignore', 'pipe', 'pipe'], ...options }),
  wait = waitForVerification, publish = runPilot,
  mirror = stageRegistry, stage = stagePilot,
  record = () => {},
} = {}) {
  pilotContext(environment);
  const context = deploymentContext(environment);
  if (environment.TANGLED_INPUT_STAGE_CONTAINER && environment.TANGLED_INPUT_STAGE_CONTAINER !== 'true') throw new Error('STAGE_CONTAINER must be true or omitted.');
  if (context.topology !== 'consolidated') throw new Error('Pilot requires the existing consolidated Services topology.');
  const clean = pilotEnvironment(environment, '/tmp/social-wire-unused-docker-config');
  // Git/rendering never receive the registry password or platform credentials.
  delete clean.DOCKER_CONFIG;
  const readGit = args => execute('git', args, { env: clean }).trim();
  const remote = readGit(['remote', 'get-url', 'origin']);
  if (!['git@tangled.org:samclemente.me/the-social-wire', 'https://tangled.org/samclemente.me/the-social-wire',
    'https://knot1.tangled.sh/did:plc:akmh2xiv3o33rhjl6v3iyn6n'].includes(remote)) throw new Error('Pilot requires canonical Tangled origin.');
  assertCurrentBranch(context, readGit);
  await wait(context, { attempts: 1, intervalMS: 0 });
  const receipt = await publish({ cwd, environment });
  record('atcr-accepted', receipt);
  assertCurrentBranch(context, readGit);
  if (environment.TANGLED_INPUT_STAGE_CONTAINER === 'true') {
    assertCurrentBranch(context, readGit);
    const mirrored = mirror(receipt, { cwd, environment });
    record('vcr-staged', mirrored);
    return await stage(mirrored, { cwd, environment });
  }
  return { ...receipt, staging: { platformImportVerified: false },
    rollout: 'held-pending-platform-import-proof' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  pilotWorkflow({ record: (step, receipt) => console.log(`ATCR_PILOT_CHECKPOINT ${JSON.stringify({ step, ...receipt })}`) }).then(receipt => console.log(`ATCR_PILOT_RECEIPT ${JSON.stringify(receipt)}`))
    .catch(error => { console.error(`ATCR pilot failed: ${error.message} No alias handover performed.`); process.exitCode = 1; });
}
