import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { imageIdentity } from './prepare-atcr-vercel-pilot.mjs';
import { verifyCheckout } from './tangled-verify.mjs';

const shaPattern = /^[a-f0-9]{40}$/;
const digestPattern = /^sha256:[a-f0-9]{64}$/;
const canonical = 'https://tangled.org/samclemente.me/the-social-wire';

// Development pilots run from a protected dev push or an explicit manual run.
export function developmentPilotRun(environment) {
  return ['push', 'manual'].includes(environment.TANGLED_PIPELINE_KIND) && environment.TANGLED_REF_NAME === 'dev' && environment.TANGLED_REF === 'refs/heads/dev';
}

export function pilotContext(environment) {
  if (!developmentPilotRun(environment)) throw new Error('ATCR publication requires a protected Development push or manual run.');
  if (!shaPattern.test(environment.TANGLED_SHA ?? '')) throw new Error('A full immutable commit is required.');
  if (environment.TANGLED_REPO_REPO_DID !== 'did:plc:xghnhpt5boypce72rghkjuzn' ||
    (environment.TANGLED_PIPELINE_SOURCE && environment.TANGLED_PIPELINE_SOURCE !== environment.TANGLED_REPO_REPO_DID)) throw new Error('A non-fork repository identity is required.');
  if (!/^[A-Za-z0-9._~-]{1,128}$/.test(environment.TANGLED_PIPELINE_ID ?? '')) throw new Error('A pipeline identity is required.');
  if (environment.ATCR_PUBLISH_HANDLE !== 'samclemente.me') throw new Error('ATCR publication requires the approved samclemente.me namespace.');
  const credentials = ['ATCR_DEVICE_SECRET', 'ATCR_APP_PASSWORD'].filter(key => environment[key]);
  if (credentials.length !== 1) throw new Error('Configure exactly one ATCR device secret or app password.');
  const credentialName = credentials[0], credential = environment[credentialName];
  if (/[\r\n\0]/.test(credential) || (credentialName === 'ATCR_DEVICE_SECRET' && !/^atcr_device_.+$/.test(credential))) throw new Error('ATCR credential format is invalid.');
  return { sha: environment.TANGLED_SHA, repository: environment.TANGLED_REPO_REPO_DID,
    pipeline: environment.TANGLED_PIPELINE_ID, handle: environment.ATCR_PUBLISH_HANDLE, credentialName,
    image: `atcr.io/${environment.ATCR_PUBLISH_HANDLE}/social-wire-appview:${environment.TANGLED_SHA}` };
}

// An allowlist prevents future deployment/registry secrets from reaching builds or smoke tests.
export function pilotEnvironment(environment, dockerConfig) {
  return { ...Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NIX_SSL_CERT_FILE', 'GIT_SSL_CAINFO', 'NODE_EXTRA_CA_CERTS'].filter(key => environment[key] !== undefined).map(key => [key, environment[key]])), DOCKER_CONFIG: dockerConfig };
}

export function command(command, args, { cwd, environment, input, capture = false, trim = true } = {}) {
  const result = spawnSync(command, args, { cwd, env: environment, input, encoding: 'utf8',
    timeout: 30 * 60 * 1000, maxBuffer: 2 * 1024 * 1024,
    stdio: capture || input !== undefined ? ['pipe', 'pipe', 'pipe'] : 'inherit' });
  // Never include command output: registry clients can echo credential-bearing errors.
  if (result.error || result.status !== 0) throw new Error(`${command} ${args[0] ?? ''} failed; ATCR publication stopped.`);
  return capture ? (trim ? result.stdout.trim() : result.stdout) : '';
}

export async function runPilot({ cwd = process.cwd(), environment = process.env, execute = command,
  beforePublication,
  checkout = sha => verifyCheckout(sha, { cwd }),
  createDirectory = () => mkdtempSync(join(tmpdir(), 'social-wire-atcr-')),
  removeDirectory = path => rmSync(path, { recursive: true, force: true }),
} = {}) {
  const context = pilotContext(environment);
  const before = checkout(context.sha);
  const directory = createDirectory();
  // Auth is confined to registry operations; the build and smoke config stays empty.
  const clean = pilotEnvironment(environment, join(directory, 'build'));
  const registry = pilotEnvironment(environment, join(directory, 'registry'));
  const run = (args, options = {}) => execute('docker', args, { cwd, environment: clean, ...options });
  try {
    run(['buildx', 'build', '--load', '--provenance=false', '--platform', 'linux/amd64', '--file', 'services/appview/Dockerfile.container', '--tag', context.image,
      '--label', `org.opencontainers.image.revision=${context.sha}`, '--label', `org.opencontainers.image.source=${canonical}`, '.']);
    const builtInspection = run(['image', 'inspect', context.image], { capture: true });
    const acceptedLocalImageID = JSON.parse(builtInspection)[0]?.Id;
    const acceptedIdentity = imageIdentity(builtInspection);
    if (!digestPattern.test(acceptedLocalImageID ?? '')) throw new Error('Built image identity is invalid.');
    execute(process.execPath, ['scripts/ci/verify-container-image.mjs', acceptedLocalImageID], { cwd, environment: clean });
    if (beforePublication) await beforePublication();
    const tested = checkout(context.sha);
    if (tested.tree !== before.tree || tested.commit !== before.commit) throw new Error('Source changed during image acceptance.');
    run(['login', 'atcr.io', '--username', context.handle, '--password-stdin'], { environment: registry, input: `${environment[context.credentialName]}\n`, capture: true });
    run(['push', context.image], { environment: registry, capture: true });
    const rawManifest = run(['buildx', 'imagetools', 'inspect', '--raw', context.image], { environment: registry, capture: true, trim: false });
    const published = JSON.parse(rawManifest);
    // Request Docker's registry descriptor rather than accepting a mutable tag in the receipt.
    const descriptor = JSON.parse(run(['buildx', 'imagetools', 'inspect', '--format', '{{json .Manifest}}', context.image], { environment: registry, capture: true }));
    const digest = descriptor.digest;
    if (!digestPattern.test(digest) || digest !== `sha256:${createHash('sha256').update(rawManifest).digest('hex')}` || published.schemaVersion !== 2 || !digestPattern.test(published.config?.digest ?? '') || !Array.isArray(published.layers)) throw new Error('Published manifest does not identify the accepted runtime image.');
    const reference = `${context.image.slice(0, context.image.lastIndexOf(':'))}@${digest}`;
    // Remove the local tag and image before pulling: smoke acceptance must use registry content.
    run(['image', 'rm', context.image]);
    run(['pull', '--platform', 'linux/amd64', reference], { environment: registry, capture: true });
    const pulledInspection = run(['image', 'inspect', reference], { capture: true });
    const imageID = JSON.parse(pulledInspection)[0]?.Id;
    if (!digestPattern.test(imageID ?? '') || !isDeepStrictEqual(imageIdentity(pulledInspection), acceptedIdentity)) throw new Error('Pulled image differs from the accepted image.');
    execute(process.execPath, ['scripts/ci/verify-container-image.mjs', reference], { cwd, environment: clean });
    const after = checkout(context.sha);
    if (after.tree !== before.tree || after.commit !== before.commit) throw new Error('Source changed during publication.');
    const tip = execute('git', ['ls-remote', '--exit-code', 'origin', 'refs/heads/dev'], { cwd, environment: clean, capture: true }).trim();
    if (tip !== `${context.sha}\trefs/heads/dev`) throw new Error('Development moved; an older run cannot update latest.');
    const latestTag = `${reference.split('@')[0]}:latest`;
    run(['tag', reference, latestTag]);
    run(['push', latestTag], { environment: registry, capture: true });
    const latest = JSON.parse(run(['buildx', 'imagetools', 'inspect', '--format', '{{json .Manifest}}', latestTag], { environment: registry, capture: true }));
    if (latest.digest !== digest) throw new Error('Latest tag differs from the accepted manifest.');
    return { version: 2, service: 'appview', environment: 'development', repository: context.repository,
      pipeline: context.pipeline, commit: context.sha, tree: after.tree, image: reference, digest, imageID, acceptedLocalImageID,
      latestTag, latestDigest: digest,
      deployment: 'not-deployed' };
  } finally {
    removeDirectory(directory);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runPilot().then(receipt => console.log(`ATCR_PILOT_RECEIPT ${JSON.stringify(receipt)}`))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
