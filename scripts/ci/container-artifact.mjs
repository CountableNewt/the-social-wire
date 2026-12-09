import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const repository = 'did:plc:akmh2xiv3o33rhjl6v3iyn6n';
const project = 'prj_LvFeZ9T0TFKITd8TmARy0a0sj8nV';
const sha = /^[a-f0-9]{40}$/;
const digest = /^sha256:[a-f0-9]{64}$/;
const pipeline = /^[A-Za-z0-9._~-]{1,128}$/;
const atcrRepository = 'atcr.io/samclemente.me/social-wire-appview';
const vcrRepository = 'vcr.vercel.com/sam-clemente-s-team/the-social-wire-web/social-wire-appview';
export const artifactPath = 'config/appview-container-artifact.json';

// Every Go Function runs the same accepted image. Each service's generated
// wrapper adds only APPVIEW_SURFACE, which cmd/container reads at startup.
export const containerSurfaces = Object.freeze(['reader', 'publishing', 'scheduling', 'analytics', 'integrations', 'maintenance']);
export const surfaceVariable = 'APPVIEW_SURFACE';
export const wrapperName = surface => `Dockerfile.${surface}.accepted`;
export const containerWrapper = (image, surface) => `FROM ${image}\nENV ${surfaceVariable}=${surface}\n`;
export const platformImagePattern = surface =>
  new RegExp(`^vcr\\.vercel\\.com/sam-clemente-s-team/the-social-wire-web/${surface}@(sha256:[a-f0-9]{64})$`);

export function readContainerArtifact(cwd, manualInput) {
  const path = join(cwd, artifactPath);
  let info;
  try { info = lstatSync(path); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (info && manualInput !== undefined) throw new Error('Select either the reviewed container manifest or the explicit artifact input, not both.');
  if (!info && manualInput === undefined) return null;
  if (info && (!info.isFile() || info.size > 65536)) throw new Error('Container artifact manifest must be a bounded regular source file.');
  if (!info && (typeof manualInput !== 'string' || Buffer.byteLength(manualInput) > 65536)) throw new Error('Container artifact input must be bounded JSON.');
  let manifest;
  try { manifest = JSON.parse(info ? readFileSync(path, 'utf8') : manualInput); } catch { throw new Error('Container artifact manifest is not valid JSON.'); }
  return validateContainerArtifact(manifest);
}

// These are every source path read by Dockerfile.container. A release may
// change unrelated clients or release machinery without rebuilding this image.
export const containerImageInputs = Object.freeze([
  '.dockerignore',
  'services/appview/Dockerfile.container',
  'services/appview/go.mod',
  'services/appview/go.sum',
  'services/appview/cmd/container',
  'services/appview/internal',
]);

function immutableImage(value, expectedRepository) {
  return value && digest.test(value.digest ?? '') && value.image === `${expectedRepository}@${value.digest}`;
}

// The manifest is a reviewed source record, not a claim that an arbitrary pasted
// receipt was authenticated. The release runner separately verifies live Dev.
export function validateContainerArtifact(manifest) {
  if (manifest?.version !== 2 || manifest.service !== 'appview' || manifest.repository !== repository ||
    !isDeepStrictEqual(manifest.surfaces, containerSurfaces) ||
    !sha.test(manifest.source?.commit ?? '') || !sha.test(manifest.source?.tree ?? '') || !pipeline.test(manifest.source?.pipeline ?? '') ||
    !immutableImage(manifest.atcr, atcrRepository) || !immutableImage(manifest.vcr, vcrRepository)) throw new Error('A reviewed immutable AppView container manifest is required.');
  const development = manifest.development;
  if (!development || !/^dpl_[A-Za-z0-9]+$/.test(development.deploymentId ?? '') || development.projectId !== project ||
    development.commit !== manifest.source.commit || development.branch !== 'dev' || development.target !== 'preview' ||
    development.readyState !== 'READY' || development.vcrImage !== manifest.vcr.image || development.surfacesHealthy !== true) throw new Error('Development acceptance must identify the same container artifact and source.');
  let url;
  try { url = new URL(development.url); } catch { throw new Error('Development acceptance requires a deployment-local HTTPS URL.'); }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.endsWith('.vercel.app') ||
    url.pathname !== '/' || url.search || url.hash || url.port) throw new Error('Development acceptance requires a deployment-local HTTPS URL.');
  return manifest;
}

export function containerInputChanges(sourceCommit, releaseCommit, readGit) {
  return readGit(['diff', '--name-only', sourceCommit, releaseCommit, '--', ...containerImageInputs]).trim();
}

export function verifyContainerArtifactSource(manifest, { cwd = process.cwd(),
  readGit = args => execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 60_000 }).trim(),
} = {}) {
  validateContainerArtifact(manifest);
  const sourceCommit = readGit(['rev-parse', '--verify', `${manifest.source.commit}^{commit}`]).trim();
  const sourceTree = readGit(['rev-parse', '--verify', `${manifest.source.commit}^{tree}`]).trim();
  const releaseCommit = readGit(['rev-parse', '--verify', 'HEAD^{commit}']).trim();
  if (sourceCommit !== manifest.source.commit || sourceTree !== manifest.source.tree || !sha.test(releaseCommit)) throw new Error('Artifact source commit/tree differs from the reviewed manifest.');
  if (containerInputChanges(sourceCommit, releaseCommit, readGit)) throw new Error('Container image inputs changed since Development acceptance; accept a new image before release.');
  return { sourceCommit, sourceTree, releaseCommit };
}

// Replace each native Go service with a container wrapper of one digest-pinned
// image while keeping routes, schedules, limits and the Web service unchanged.
export function containerServices(configuration, image) {
  const config = structuredClone(configuration);
  if (!isDeepStrictEqual(config.regions, ['sfo1']) || config.env?.RUNTIME_MODE !== 'serverless' ||
    config.env?.DATABASE_BACKEND !== 'turso' || config.env?.JOBS_RUNNER_MODE !== 'external') throw new Error('Native AppView configuration differs from the accepted runtime policy.');
  for (const surface of containerSurfaces) {
    const native = config.services?.[surface];
    const limits = native?.functions?.[`cmd/${surface}/main.go`];
    if (native?.root !== 'services/appview' || native.framework !== 'go' || native.entrypoint !== `cmd/${surface}/main.go` ||
      limits?.maxDuration !== 300 || !isDeepStrictEqual(limits.regions, ['sfo1'])) throw new Error(`Native ${surface} configuration differs from the accepted runtime policy.`);
    config.services[surface] = { root: native.root, runtime: 'container', entrypoint: wrapperName(surface),
      functions: { [wrapperName(surface)]: structuredClone(limits) } };
  }
  if (Object.entries(config.services).some(([name, service]) => service.framework === 'go' && !containerSurfaces.includes(name))) throw new Error('Every Go service must use the accepted container image.');
  config.env.PORT = '8081';
  return { config, wrappers: Object.fromEntries(containerSurfaces.map(surface => [surface, containerWrapper(image, surface)])) };
}

export function applyContainerArtifact(configuration, manifest, context) {
  validateContainerArtifact(manifest);
  if (!((context.branch === 'dev' && context.target === 'preview' && context.appEnv === 'dev') ||
    (context.branch === 'main' && context.target === 'production' && context.appEnv === 'prod'))) throw new Error('Artifact releases require matching Development or Production targets.');
  return containerServices(configuration, manifest.vcr.image);
}

export function writeContainerWrappers(archive, wrappers) {
  mkdirSync(join(archive, 'services/appview'), { recursive: true });
  for (const surface of containerSurfaces) {
    writeFileSync(join(archive, 'services/appview', wrapperName(surface)), wrappers[surface], { mode: 0o600, flag: 'wx' });
  }
}

const functionPath = surface => `services/${surface}/functions/container.func/.vc-config.json`;

// Returns one verified container Function per surface, keyed by surface.
export function verifyContainerBuildOutput(outputDirectory, images) {
  const found = [];
  function visit(directory) {
    for (const item of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, item.name);
      if (item.isDirectory()) visit(path);
      else if (item.name === '.vc-config.json') {
        if (!item.isFile()) throw new Error('Function configuration must be a regular file.');
        const config = JSON.parse(readFileSync(path, 'utf8'));
        const location = relative(outputDirectory, path);
        if (config.runtime === 'container') found.push({ path: location, config });
        else if (containerSurfaces.some(surface => location.startsWith(`services/${surface}/`))) throw new Error('Build output contains a native AppView Function.');
      }
    }
  }
  visit(outputDirectory);
  if (!isDeepStrictEqual(found.map(value => value.path).sort(), containerSurfaces.map(functionPath).sort())) throw new Error('Build output must contain exactly one container Function per AppView surface.');
  return Object.fromEntries(containerSurfaces.map(surface => {
    const { config, path } = found.find(value => value.path === functionPath(surface));
    if (!platformImagePattern(surface).test(config.handler ?? '') || (images !== undefined && config.handler !== images[surface]) ||
      config.maxDuration !== 300 || !isDeepStrictEqual(config.regions, ['sfo1']) || config.command !== undefined) throw new Error(`Container output changed the accepted ${surface} image or runtime policy.`);
    return [surface, { path, runtime: config.runtime, handler: config.handler, maxDuration: config.maxDuration, regions: config.regions }];
  }));
}

export const containerHandlers = output => Object.fromEntries(Object.entries(output).map(([surface, value]) => [surface, value.handler]));

export function containerArtifactReceipt(manifest) {
  validateContainerArtifact(manifest);
  return { version: 2, environment: 'development', service: 'appview', repository: manifest.repository,
    commit: manifest.source.commit, tree: manifest.source.tree, image: manifest.atcr.image, digest: manifest.atcr.digest,
    vcrImage: manifest.vcr.image, vcrDigest: manifest.vcr.digest, vcrRuntimeVerified: true };
}

// Build the reviewed manifest from a staged, health-checked Development candidate.
export function containerArtifactManifest(staged) {
  return validateContainerArtifact({ version: 2, service: 'appview', repository: staged?.repository, surfaces: [...containerSurfaces],
    source: { commit: staged?.commit, tree: staged?.tree, pipeline: staged?.pipeline },
    atcr: { image: staged?.image, digest: staged?.digest },
    vcr: { image: staged?.vcrImage, digest: staged?.vcrDigest },
    development: { deploymentId: staged?.deployment?.id, url: staged?.deployment?.url, projectId: staged?.deployment?.project,
      commit: staged?.commit, branch: 'dev', target: 'preview', readyState: 'READY', vcrImage: staged?.vcrImage,
      surfacesHealthy: staged?.surfacesHealthy === true } });
}
