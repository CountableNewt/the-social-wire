import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertSurfaceIdentity, imageIdentity } from './prepare-atcr-vercel-pilot.mjs';
import { developmentPilotRun, pilotEnvironment } from './atcr-pilot.mjs';
import { containerSurfaces, platformImagePattern } from './container-artifact.mjs';

const project = 'prj_LvFeZ9T0TFKITd8TmARy0a0sj8nV';
const team = 'team_bkhdFggoSZpUiLHe0aLuShOR';
const teamSlug = 'sam-clemente-s-team';
const projectName = 'the-social-wire-web';
const repository = 'social-wire-appview';
const digestPattern = /^sha256:[a-f0-9]{64}$/;
const mirrorPattern = /^vcr\.vercel\.com\/sam-clemente-s-team\/the-social-wire-web\/social-wire-appview@(sha256:[a-f0-9]{64})$/;

function errorCategory(error) {
  const output = `${error.stderr ?? ''}\n${error.stdout ?? ''}`;
  if (/EAI_AGAIN|ENOTFOUND|getaddrinfo/.test(output)) return 'dns';
  if (/HTTP[^\n]*403|Forbidden|insufficient_scope|not authorized|do not have permission/i.test(output)) return 'authorization';
  if (/HTTP[^\n]*401|Unauthorized|invalid_token|token is not valid|No (?:existing )?credentials found/i.test(output)) return 'authentication';
  if (/unknown (?:command|flag)|unrecognized (?:command|option)/i.test(output)) return 'cli-usage';
  if (/Failed to load.*config|Cannot find module|ERR_MODULE_NOT_FOUND/i.test(output)) return 'configuration';
  if (/certificate|CERT_/.test(output)) return 'tls';
  if (['ENOENT', 'EACCES', 'ENOEXEC'].includes(error.code)) return 'tool';
  if (['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED'].includes(error.code) || /UND_ERR_CONNECT_TIMEOUT/.test(output)) return 'network';
  return 'undetermined';
}

export function registryCommand(tool, args, { cwd, environment, input }) {
  try {
    return execFileSync(tool, args, { cwd, env: environment, input, encoding: 'utf8', timeout: 600_000,
      maxBuffer: 2 * 1024 * 1024, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
  } catch (error) {
    const operation = tool === 'vercel' && args[0] === 'api'
      ? (args[1].includes('/token') ? 'registry-token-api' : args[1].includes('/vcr/') ? 'registry-api' : 'project-api')
      : args[0] === 'vcr' ? `vcr-${args[1]}` : args[0];
    const label = /^[a-z-]+$/.test(operation ?? '') ? operation : 'command';
    const status = Number.isInteger(error.status) ? error.status : 'unknown';
    const code = /^[A-Z0-9_]+$/.test(error.code ?? '') ? error.code : 'unavailable';
    throw new Error(`Registry staging ${label} failed (exit ${status}, code ${code}, category ${errorCategory(error)}); no deployment attempted.`);
  }
}

function registrySession(cwd, environment, directory, execute) {
  const clean = pilotEnvironment(environment, join(directory, 'docker'));
  const apiEnv = { ...clean, VERCEL_TOKEN: environment.VERCEL_WEB_TOKEN, VERCEL_ORG_ID: team, VERCEL_PROJECT_ID: project };
  const run = (tool, args, env = clean, options = {}) => execute(tool, args, { cwd, environment: env, ...options });
  const api = (path, method = 'GET', fields = {}) => JSON.parse(run('vercel', ['api',
    `${path}${path.includes('?') ? '&' : '?'}teamId=${team}`, '--method', method,
    ...Object.entries(fields).flatMap(([key, value]) => ['--raw-field', `${key}=${value}`])], apiEnv));
  const authenticate = () => {
    const p = api(`/v9/projects/${project}`);
    if (p.id !== project || p.accountId !== team || (p.rootDirectory ?? null) !== null || p.name !== projectName) throw new Error('VCR project identity differs from the existing deployment.');
    const { token } = api(`/projects/${project}/token`, 'POST', { source: 'vercel-cli' });
    if (typeof token !== 'string' || !token || token.length > 32768 || /\s|\0/.test(token)) throw new Error('VCR project authentication returned an invalid token.');
    run('docker', ['login', 'vcr.vercel.com', '--username', 'oidc', '--password-stdin'], clean, { input: token });
  };
  return { run, api, authenticate };
}

function verifiedRegistryDigest(run, image) {
  const raw = run('docker', ['buildx', 'imagetools', 'inspect', '--raw', image]);
  const descriptor = JSON.parse(run('docker', ['buildx', 'imagetools', 'inspect', '--format', '{{json .Manifest}}', image]));
  const digest = descriptor.digest;
  const manifest = JSON.parse(raw);
  if (!digestPattern.test(digest) || `sha256:${createHash('sha256').update(raw).digest('hex')}` !== digest || manifest.schemaVersion !== 2 ||
    (image.includes('@') && image.split('@')[1] !== digest)) throw new Error('VCR manifest digest could not be verified.');
  const isRuntimeManifest = value => value.schemaVersion === 2 && !value.manifests && digestPattern.test(value.config?.digest ?? '') &&
    Array.isArray(value.layers) && value.layers.every(layer => digestPattern.test(layer?.digest ?? ''));
  if (manifest.manifests !== undefined) {
    if (!['application/vnd.oci.image.index.v1+json', 'application/vnd.docker.distribution.manifest.list.v2+json'].includes(manifest.mediaType) ||
      !Array.isArray(manifest.manifests) || manifest.manifests.length < 1 || manifest.manifests.length > 10 ||
      manifest.manifests.some(value => !digestPattern.test(value?.digest ?? ''))) throw new Error('VCR image index could not be verified.');
    const runtimes = manifest.manifests.filter(value => value.platform?.os === 'linux' && value.platform?.architecture === 'amd64');
    if (runtimes.length !== 1) throw new Error('VCR image index must identify exactly one Linux amd64 runtime.');
    const childDigest = runtimes[0].digest;
    const repository = image.includes('@') ? image.split('@')[0] : image.slice(0, image.lastIndexOf(':'));
    const childRaw = run('docker', ['buildx', 'imagetools', 'inspect', '--raw', `${repository}@${childDigest}`]);
    const child = JSON.parse(childRaw);
    if (`sha256:${createHash('sha256').update(childRaw).digest('hex')}` !== childDigest || !isRuntimeManifest(child)) throw new Error('VCR runtime child manifest digest could not be verified.');
  } else if (!isRuntimeManifest(manifest)) throw new Error('VCR runtime manifest could not be verified.');
  return digest;
}

// VCR is a platform staging copy. ATCR remains the canonical accepted artifact.
export function stageRegistry(receipt, { cwd = process.cwd(), environment = process.env, execute = registryCommand } = {}) {
  if (receipt?.version !== 2 || receipt.environment !== 'development' || receipt.service !== 'appview' ||
    receipt.repository !== 'did:plc:akmh2xiv3o33rhjl6v3iyn6n' ||
    !/^[a-f0-9]{40}$/.test(receipt.commit ?? '') || receipt.commit !== environment.TANGLED_SHA ||
    !/^atcr\.io\/samclemente\.me\/social-wire-appview@sha256:[a-f0-9]{64}$/.test(receipt.image ?? '') ||
    receipt.image.split('@')[1] !== receipt.digest || !digestPattern.test(receipt.imageID ?? '') || receipt.deployment !== 'not-deployed') throw new Error('Accepted exact-commit ATCR receipt required for VCR staging.');
  if (!developmentPilotRun(environment) || environment.VERCEL_ORG_ID !== team || environment.VERCEL_WEB_PROJECT_ID !== project || !environment.VERCEL_WEB_TOKEN) throw new Error('Verified Development pilot project credentials required.');
  const directory = mkdtempSync(join(tmpdir(), 'social-wire-vcr-'));
  const { run, api, authenticate } = registrySession(cwd, environment, directory, execute);
  try {
    const p = api(`/v9/projects/${project}`);
    if (p.id !== project || p.accountId !== team || (p.rootDirectory ?? null) !== null || p.name !== projectName) throw new Error('VCR project identity differs from the existing deployment.');
    const acceptedRaw = run('docker', ['image', 'inspect', receipt.image]);
    if (JSON.parse(acceptedRaw)[0]?.Id !== receipt.imageID) throw new Error('Accepted local image differs from ATCR receipt.');
    const accepted = imageIdentity(acceptedRaw);
    // The CLI's VCR scope resolver reads team metadata. Project-scoped API
    // requests avoid requiring that unrelated team-read permission.
    const list = api(`/v1/vcr/repository?projectId=${project}&limit=100`);
    if (!Array.isArray(list.repositories) || list.nextCursor || list.pagination?.next) throw new Error('VCR repositories could not be completely inspected.');
    if (!list.repositories.some(value => value.name === repository)) {
      const created = api('/v1/vcr/repository', 'POST', { projectId: project, name: repository });
      if (created.repository?.name !== repository) throw new Error('VCR repository creation returned an unexpected identity.');
    }
    authenticate();
    const name = `vcr.vercel.com/${teamSlug}/${projectName}/${repository}`;
    const tag = `${name}:${receipt.commit}`;
    run('docker', ['tag', receipt.image, tag]);
    run('docker', ['push', tag]);
    const digest = verifiedRegistryDigest(run, tag);
    const vcrImage = `${name}@${digest}`;
    run('docker', ['image', 'rm', tag]);
    run('docker', ['pull', '--platform', 'linux/amd64', vcrImage]);
    if (!isDeepStrictEqual(accepted, imageIdentity(run('docker', ['image', 'inspect', vcrImage])))) throw new Error('VCR staging changed accepted runtime contents.');
    return { ...receipt, vcrImage, vcrDigest: digest, vcrRepository: repository,
      vcrRuntimeVerified: true, applicationRebuilt: false, platformImportVerified: false };
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

// Each Services wrapper adds only its surface selection to the accepted image.
// Verify every real registry artifact before deploying the prebuilt output.
export function verifyPlatformImport(receipt, platformImages, { cwd = process.cwd(), environment = process.env,
  execute = registryCommand, releaseSource,
} = {}) {
  const mirror = mirrorPattern.exec(receipt?.vcrImage ?? '');
  const platforms = containerSurfaces.map(surface => [surface, platformImagePattern(surface).exec(platformImages?.[surface] ?? '')]);
  if (!mirror || platforms.some(([, match]) => !match) || Object.keys(platformImages).length !== containerSurfaces.length ||
    receipt.version !== 2 || receipt.environment !== 'development' || receipt.vcrDigest !== mirror[1] || receipt.vcrRuntimeVerified !== true || receipt.service !== 'appview' ||
    receipt.repository !== 'did:plc:akmh2xiv3o33rhjl6v3iyn6n' || !/^[a-f0-9]{40}$/.test(receipt.commit ?? '') || !/^[a-f0-9]{40}$/.test(receipt.tree ?? '') ||
    !/^atcr\.io\/samclemente\.me\/social-wire-appview@sha256:[a-f0-9]{64}$/.test(receipt.image ?? '') || receipt.image.split('@')[1] !== receipt.digest) throw new Error('Verified ATCR and VCR artifact references are required for platform import.');
  const branch = environment.TANGLED_REF_NAME;
  const matchesRelease = releaseSource && releaseSource.sourceCommit === receipt.commit && releaseSource.sourceTree === receipt.tree &&
    releaseSource.releaseCommit === environment.TANGLED_SHA && /^[a-f0-9]{40}$/.test(releaseSource.releaseCommit);
  const manual = environment.TANGLED_PIPELINE_KIND === 'manual';
  const protectedPush = environment.TANGLED_PIPELINE_KIND === 'push' && environment.TANGLED_REPO_REPO_DID === receipt.repository &&
    (!environment.TANGLED_PIPELINE_SOURCE || environment.TANGLED_PIPELINE_SOURCE === receipt.repository);
  const pilot = developmentPilotRun(environment) && receipt.commit === environment.TANGLED_SHA;
  if ((!manual && !protectedPush) || !['dev', 'main'].includes(branch) || environment.TANGLED_REF !== `refs/heads/${branch}` ||
    (!matchesRelease && !pilot) || environment.VERCEL_ORG_ID !== team ||
    environment.VERCEL_WEB_PROJECT_ID !== project || !environment.VERCEL_WEB_TOKEN) throw new Error('Platform import requires the verified protected release source and existing project credentials.');
  const directory = mkdtempSync(join(tmpdir(), 'social-wire-platform-import-'));
  const { run, authenticate } = registrySession(cwd, environment, directory, execute);
  try {
    authenticate();
    verifiedRegistryDigest(run, receipt.vcrImage);
    run('docker', ['pull', '--platform', 'linux/amd64', receipt.vcrImage]);
    const accepted = imageIdentity(run('docker', ['image', 'inspect', receipt.vcrImage]));
    for (const surface of containerSurfaces) {
      const image = platformImages[surface];
      verifiedRegistryDigest(run, image);
      run('docker', ['pull', '--platform', 'linux/amd64', image]);
      assertSurfaceIdentity(accepted, imageIdentity(run('docker', ['image', 'inspect', image])), surface);
    }
    return { platformImages: { ...platformImages }, platformImportVerified: true, applicationRebuilt: false };
  } finally { rmSync(directory, { recursive: true, force: true }); }
}
