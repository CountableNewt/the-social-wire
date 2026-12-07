import { isDeepStrictEqual } from 'node:util';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { verifyCheckout } from './tangled-verify.mjs';
import { pilotEnvironment } from './atcr-pilot.mjs';
import { deploymentContext, deploymentTargets, assertCurrentBranch, prepareSourceArchive, verifyPreviewDomainStaging,
  deploymentArguments, verifyCandidate, waitForVerification, command } from './tangled-deploy.mjs';
import { pilotInput } from './prepare-atcr-vercel-pilot.mjs';
import { platformImagePattern, verifyPlatformImport } from './stage-atcr-vcr.mjs';

const teamID = 'team_bkhdFggoSZpUiLHe0aLuShOR';
const projectID = 'prj_LvFeZ9T0TFKITd8TmARy0a0sj8nV';
const teamSlug = 'sam-clemente-s-team';
const projectName = 'the-social-wire-web';
const vcrPattern = /^vcr\.vercel\.com\/([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9-]*)\/social-wire-appview@(sha256:[a-f0-9]{64})$/;

export function prebuiltPilotConfiguration(configuration, receipt, context) {
  const match = vcrPattern.exec(receipt?.vcrImage ?? '');
  if (!match || receipt.vcrDigest !== match[3] || receipt.vcrRepository !== 'social-wire-appview' || receipt.vcrRuntimeVerified !== true) throw new Error('A verified immutable VCR mirror is required.');
  // Services accepts Dockerfile entrypoints, not OCI-reference entrypoints.
  // The generated file contains only FROM <accepted digest>, never a compile.
  const { config } = pilotInput(configuration, receipt, context);
  config.services.integrations = { root: 'services/appview', runtime: 'container', entrypoint: 'Dockerfile.integrations.accepted',
    functions: { 'Dockerfile.integrations.accepted': { maxDuration: 300, regions: ['sfo1'] } } };
  // Vercel reconciles branch schedules when a candidate deploys, before alias
  // handover. Preserve the native maintenance key and cadence so staging does
  // not remove the Development dispatcher from the control plane.
  config.env.PORT = '8081';
  return config;
}

export function verifyContainerBuildOutput(outputDirectory, image) {
  const found = [];
  function visit(directory) {
    for (const item of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, item.name);
      if (item.isDirectory()) visit(path);
      else if (item.name === '.vc-config.json') {
        if (!item.isFile()) throw new Error('Function configuration must be a regular file.');
        const config = JSON.parse(readFileSync(path, 'utf8'));
        if (config.runtime === 'container') found.push({ path: relative(outputDirectory, path), config });
      }
    }
  }
  visit(outputDirectory);
  if (found.length !== 1 || found[0].path !== 'services/integrations/functions/container.func/.vc-config.json') throw new Error('Build output must contain only the integrations container Function.');
  const { config, path } = found[0];
  if (!platformImagePattern.test(config.handler ?? '') || (image !== undefined && config.handler !== image) ||
    config.maxDuration !== 300 || !isDeepStrictEqual(config.regions, ['sfo1']) || config.command !== undefined) throw new Error('Container output changed the accepted image or runtime policy.');
  return { path, runtime: config.runtime, handler: config.handler, maxDuration: config.maxDuration, regions: config.regions };
}

// Stage one existing-project Development candidate. Alias activation is absent.
export async function stagePilot(receipt, { cwd = process.cwd(), environment = process.env, execute = command,
  checkout = sha => verifyCheckout(sha, { cwd }), wait = waitForVerification,
  prepare = prepareSourceArchive, verify = verifyCandidate, verifyDomains = verifyPreviewDomainStaging, verifyImport = verifyPlatformImport,
  createDirectory = () => mkdtempSync(join(tmpdir(), 'social-wire-atcr-stage-')),
  removeDirectory = path => rmSync(path, { recursive: true, force: true }),
} = {}) {
  const context = deploymentContext(environment);
  if (context.branch !== 'dev' || context.target !== 'preview' || context.topology !== 'consolidated' ||
    context.repo !== 'did:plc:akmh2xiv3o33rhjl6v3iyn6n' || environment.VERCEL_ORG_ID !== teamID ||
    environment.VERCEL_WEB_PROJECT_ID !== projectID || !environment.VERCEL_WEB_TOKEN) throw new Error('Pilot staging requires the existing canonical Development project.');
  if (receipt?.commit !== context.sha) throw new Error('Pilot image belongs to another source revision.');
  const before = checkout(context.sha);
  if (receipt.tree !== before.tree) throw new Error('Pilot receipt tree differs from the staging source.');
  const [target] = deploymentTargets(context, environment, { cwd });
  const clean = pilotEnvironment(environment, '/tmp/social-wire-unused-docker-config');
  delete clean.DOCKER_CONFIG;
  const readGit = args => execute('git', args, { cwd, environment: clean, capture: true, timeout: 60_000 });
  const remote = readGit(['remote', 'get-url', 'origin']).trim();
  if (!['git@tangled.org:samclemente.me/the-social-wire', 'https://tangled.org/samclemente.me/the-social-wire',
    'https://knot1.tangled.sh/did:plc:akmh2xiv3o33rhjl6v3iyn6n'].includes(remote)) throw new Error('Pilot staging requires canonical Tangled origin.');
  assertCurrentBranch(context, readGit);
  await wait(context, { attempts: 1, intervalMS: 0 });
  const deployEnvironment = { ...clean, VERCEL_TOKEN: environment.VERCEL_WEB_TOKEN, VERCEL_ORG_ID: teamID, VERCEL_PROJECT_ID: projectID,
    APP_ENV: 'dev', VERCEL_GIT_COMMIT_REF: 'dev', DEPLOY_SCHEMA_INITIALIZATION: 'false' };
  verifyDomains(target, context, deployEnvironment, execute, cwd);
  const directory = createDirectory();
  try {
    const archive = join(directory, 'source');
    prepare(cwd, archive, context, clean, execute);
    const options = { cwd: archive, environment: deployEnvironment, capture: true };
    const project = JSON.parse(execute('vercel', ['api', `/v9/projects/${projectID}?teamId=${teamID}`, '--method', 'GET'], options));
    const image = vcrPattern.exec(receipt.vcrImage ?? '');
    if (!image || project.id !== projectID || project.accountId !== teamID || (project.rootDirectory ?? null) !== null ||
      image[1] !== teamSlug || project.name !== projectName || project.name !== image[2]) throw new Error('VCR image owner/project differs from the approved deployment.');
    const rendererEnvironment = { ...clean, APP_ENV: 'dev', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'dev' };
    const native = JSON.parse(execute('bun', ['scripts/render-vercel-config.ts'], { cwd: archive, environment: rendererEnvironment, capture: true }));
    const config = prebuiltPilotConfiguration(native, receipt, context);
    mkdirSync(join(archive, 'services/appview'), { recursive: true });
    writeFileSync(join(archive, 'services/appview/Dockerfile.integrations.accepted'), `FROM ${receipt.vcrImage}\n`, { mode: 0o600, flag: 'wx' });
    writeFileSync(join(archive, 'vercel.json'), `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
    rmSync(join(archive, 'vercel.ts'), { force: true });
    mkdirSync(join(archive, '.vercel'), { recursive: true, mode: 0o700 });
    writeFileSync(join(archive, '.vercel/project.json'), JSON.stringify({ orgId: teamID, projectId: projectID }), { mode: 0o600 });
    execute('vercel', ['pull', '--yes', '--environment', 'preview', '--git-branch', 'dev'], options);
    // The FROM-only wrapper reuses the verified source image; its default
    // BuildKit attestation duplicates provenance already verified by the pilot.
    execute('vercel', ['build', '--environment', 'preview'], {
      ...options,
      environment: { ...deployEnvironment, BUILDX_NO_DEFAULT_ATTESTATIONS: '1' },
    });
    const outputDirectory = join(archive, '.vercel/output');
    const containerOutput = verifyContainerBuildOutput(outputDirectory);
    const imported = verifyImport(receipt, containerOutput.handler, { cwd: archive, environment });
    if (imported.platformImportVerified !== true || imported.platformImage !== containerOutput.handler) throw new Error('Platform import did not verify the generated container output.');
    verifyContainerBuildOutput(outputDirectory, imported.platformImage);
    assertCurrentBranch(context, readGit);
    verifyDomains(target, context, deployEnvironment, execute, archive);
    const output = execute('vercel', [...deploymentArguments(context, target), '--env', 'PORT=8081', '--prebuilt', '--archive=tgz',
      '--meta', `integrationsImageSourceCommit=${receipt.commit}`, '--meta', `integrationsAtcrDigest=${receipt.digest}`, '--meta', `integrationsVcrDigest=${receipt.vcrDigest}`], options);
    const url = new URL(output.trim().split(/\s+/).at(-1));
    if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.endsWith('.vercel.app') || url.pathname !== '/' || url.search || url.hash) throw new Error('Vercel returned an invalid staged deployment URL.');
    const candidate = { ...target, url: url.origin, archive, environment: deployEnvironment, artifact: receipt };
    const id = verify(candidate, context, execute);
    assertCurrentBranch(context, readGit);
    verifyDomains(target, context, deployEnvironment, execute, archive);
    const after = checkout(context.sha);
    if (before.commit !== after.commit || before.tree !== after.tree) throw new Error('Source changed while staging the pilot.');
    return { ...receipt, ...imported, deployment: { id, url: url.origin, project: projectID, target: 'preview' }, containerOutput,
      applicationRebuilt: false, aliasesActivated: false, rollout: 'staged-pending-service-acceptance' };
  } finally {
    removeDirectory(directory);
  }
}
