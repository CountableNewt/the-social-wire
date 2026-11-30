import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const repository = 'did:plc:akmh2xiv3o33rhjl6v3iyn6n';
const project = 'prj_LvFeZ9T0TFKITd8TmARy0a0sj8nV';
const sha = /^[a-f0-9]{40}$/;
const digest = /^sha256:[a-f0-9]{64}$/;
const pipeline = /^[A-Za-z0-9._~-]{1,128}$/;
const atcrRepository = 'atcr.io/samclemente.me/social-wire-integrations';
const vcrRepository = 'vcr.vercel.com/sam-clemente-s-team/the-social-wire-web/social-wire-integrations';

export function readIntegrationsArtifact(cwd, manualInput) {
  const path = join(cwd, 'config/integrations-artifact.json');
  let info;
  try { info = lstatSync(path); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (info && manualInput !== undefined) throw new Error('Select either the reviewed integrations manifest or the explicit artifact input, not both.');
  if (!info && manualInput === undefined) return null;
  if (info && (!info.isFile() || info.size > 65536)) throw new Error('Integrations artifact manifest must be a bounded regular source file.');
  if (!info && (typeof manualInput !== 'string' || Buffer.byteLength(manualInput) > 65536)) throw new Error('Integrations artifact input must be bounded JSON.');
  let manifest;
  try { manifest = JSON.parse(info ? readFileSync(path, 'utf8') : manualInput); } catch { throw new Error('Integrations artifact manifest is not valid JSON.'); }
  return validateIntegrationsArtifact(manifest);
}

// These are every source path read by Dockerfile.integrations. A release may
// change unrelated clients or release machinery without rebuilding this image.
export const integrationsImageInputs = Object.freeze([
  '.dockerignore',
  'services/appview/Dockerfile.integrations',
  'services/appview/go.mod',
  'services/appview/go.sum',
  'services/appview/cmd/integrations',
  'services/appview/internal',
]);

function immutableImage(value, expectedRepository) {
  return value && digest.test(value.digest ?? '') && value.image === `${expectedRepository}@${value.digest}`;
}

// The manifest is a reviewed source record, not a claim that an arbitrary pasted
// receipt was authenticated. The release runner separately verifies live Dev.
export function validateIntegrationsArtifact(manifest) {
  if (manifest?.version !== 1 || manifest.service !== 'integrations' || manifest.repository !== repository ||
    !sha.test(manifest.source?.commit ?? '') || !sha.test(manifest.source?.tree ?? '') || !pipeline.test(manifest.source?.pipeline ?? '') ||
    !immutableImage(manifest.atcr, atcrRepository) || !immutableImage(manifest.vcr, vcrRepository)) throw new Error('A reviewed immutable integrations artifact manifest is required.');
  const development = manifest.development;
  if (!development || !/^dpl_[A-Za-z0-9]+$/.test(development.deploymentId ?? '') || development.projectId !== project ||
    development.commit !== manifest.source.commit || development.branch !== 'dev' || development.target !== 'preview' ||
    development.readyState !== 'READY' || development.vcrImage !== manifest.vcr.image || development.integrationsHealthy !== true) throw new Error('Development acceptance must identify the same integrations artifact and source.');
  let url;
  try { url = new URL(development.url); } catch { throw new Error('Development acceptance requires a deployment-local HTTPS URL.'); }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.endsWith('.vercel.app') ||
    url.pathname !== '/' || url.search || url.hash || url.port) throw new Error('Development acceptance requires a deployment-local HTTPS URL.');
  return manifest;
}

export function verifyIntegrationsArtifactSource(manifest, { cwd = process.cwd(),
  readGit = args => execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 60_000 }).trim(),
} = {}) {
  validateIntegrationsArtifact(manifest);
  const sourceCommit = readGit(['rev-parse', '--verify', `${manifest.source.commit}^{commit}`]).trim();
  const sourceTree = readGit(['rev-parse', '--verify', `${manifest.source.commit}^{tree}`]).trim();
  const releaseCommit = readGit(['rev-parse', '--verify', 'HEAD^{commit}']).trim();
  if (sourceCommit !== manifest.source.commit || sourceTree !== manifest.source.tree || !sha.test(releaseCommit)) throw new Error('Artifact source commit/tree differs from the reviewed manifest.');
  const changes = readGit(['diff', '--name-only', sourceCommit, releaseCommit, '--', ...integrationsImageInputs]).trim();
  if (changes) throw new Error('Integrations image inputs changed since Development acceptance; accept a new image before release.');
  return { sourceCommit, sourceTree, releaseCommit };
}

export function applyIntegrationsArtifact(configuration, manifest, context) {
  validateIntegrationsArtifact(manifest);
  if (!((context.branch === 'dev' && context.target === 'preview' && context.appEnv === 'dev') ||
    (context.branch === 'main' && context.target === 'production' && context.appEnv === 'prod'))) throw new Error('Artifact releases require matching Development or Production targets.');
  const config = structuredClone(configuration);
  const native = config.services?.integrations;
  const limits = native?.functions?.['cmd/integrations/main.go'];
  if (native?.root !== 'services/appview' || native.framework !== 'go' || native.entrypoint !== 'cmd/integrations/main.go' ||
    limits?.maxDuration !== 300 || !isDeepStrictEqual(limits.regions, ['sfo1']) || !isDeepStrictEqual(config.regions, ['sfo1']) ||
    config.env?.RUNTIME_MODE !== 'serverless' || config.env?.DATABASE_BACKEND !== 'turso' || config.env?.JOBS_RUNNER_MODE !== 'external') throw new Error('Native integrations configuration differs from the accepted runtime policy.');
  config.services.integrations = { root: native.root, runtime: 'container', entrypoint: 'Dockerfile.integrations.accepted',
    functions: { 'Dockerfile.integrations.accepted': structuredClone(limits) } };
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
  if (!/^vcr\.vercel\.com\/sam-clemente-s-team\/the-social-wire-web\/integrations@sha256:[a-f0-9]{64}$/.test(config.handler ?? '') ||
    (image !== undefined && config.handler !== image) || config.maxDuration !== 300 || !isDeepStrictEqual(config.regions, ['sfo1']) || config.command !== undefined) throw new Error('Container output changed the accepted image or runtime policy.');
  return { path, runtime: config.runtime, handler: config.handler, maxDuration: config.maxDuration, regions: config.regions };
}

export function integrationsArtifactReceipt(manifest) {
  validateIntegrationsArtifact(manifest);
  return { version: 1, environment: 'development', service: 'integrations', repository: manifest.repository,
    commit: manifest.source.commit, tree: manifest.source.tree, image: manifest.atcr.image, digest: manifest.atcr.digest,
    vcrImage: manifest.vcr.image, vcrDigest: manifest.vcr.digest, vcrRuntimeVerified: true };
}
