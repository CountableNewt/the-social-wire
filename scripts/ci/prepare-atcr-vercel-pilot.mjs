import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const imagePattern = /^atcr\.io\/samclemente\.me\/social-wire-integrations@(sha256:[a-f0-9]{64})$/;

// This produces an experimental deployment input, never a release approval.
export function pilotInput(configuration, receipt, context) {
  if (context.branch !== 'dev' || context.target !== 'preview' || context.appEnv !== 'dev') throw new Error('Container pilot is Development-only.');
  if (receipt?.version !== 1 || receipt.service !== 'integrations' || receipt.environment !== 'development' ||
    receipt.repository !== 'did:plc:akmh2xiv3o33rhjl6v3iyn6n' ||
    !/^[a-f0-9]{40}$/.test(receipt.commit ?? '') || receipt.commit !== context.sha ||
    !/^[a-f0-9]{40}$/.test(receipt.tree ?? '') || !/^[A-Za-z0-9._~-]{1,128}$/.test(receipt.pipeline ?? '') ||
    !/^sha256:[a-f0-9]{64}$/.test(receipt.imageID ?? '') ||
    !imagePattern.test(receipt.image ?? '') || receipt.image.split('@')[1] !== receipt.digest ||
    receipt.deployment !== 'not-deployed') throw new Error('An exact-revision accepted ATCR receipt is required.');
  const config = structuredClone(configuration);
  const service = config.services?.integrations;
  if (service?.framework !== 'go' || service.root !== 'services/appview' || service.entrypoint !== 'cmd/integrations/main.go') throw new Error('Unexpected native integrations service configuration.');
  const nativeFunction = service.functions?.['cmd/integrations/main.go'];
  if (nativeFunction?.maxDuration !== 300 || JSON.stringify(nativeFunction.regions) !== '["sfo1"]' ||
    JSON.stringify(config.regions) !== '["sfo1"]' || config.env?.RUNTIME_MODE !== 'serverless' ||
    config.env?.DATABASE_BACKEND !== 'turso' || config.env?.JOBS_RUNNER_MODE !== 'external') throw new Error('Runtime policy differs from the approved pilot.');
  config.services.integrations = {
    root: service.root, framework: 'container', entrypoint: 'Dockerfile.integrations.accepted',
    functions: { 'Dockerfile.integrations.accepted': structuredClone(nativeFunction) },
  };
  return { config, dockerfile: `FROM ${receipt.image}\n` };
}

export function imageIdentity(raw) {
  const [image] = JSON.parse(raw);
  if (!image?.Config || !Array.isArray(image.RootFS?.Layers) || !image.RootFS.Layers.length ||
    image.Os !== 'linux' || image.Architecture !== 'amd64') throw new Error('Expected a Linux amd64 runtime image.');
  return { config: image.Config, rootfs: image.RootFS, os: image.Os, architecture: image.Architecture };
}

// Isolated context has no source, toolchain or COPY/RUN instruction. Vercel must
// still prove its own import/runtime identity before any alias handover.
export function verifyStagingWrapper(receipt, dockerfile, {
  environment = {}, execute,
} = {}) {
  if (!imagePattern.test(receipt.image ?? '') || dockerfile !== `FROM ${receipt.image}\n`) throw new Error('Only a digest-pinned, source-free wrapper is permitted.');
  const directory = mkdtempSync(join(tmpdir(), 'social-wire-atcr-wrapper-'));
  const tag = `social-wire-integrations-wrapper:${receipt.commit}`;
  const run = execute ?? (args => execFileSync('docker', args, {
    env: { ...environment, DOCKER_CONFIG: join(directory, 'docker') },
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 600_000,
  }));
  try {
    writeFileSync(join(directory, 'Dockerfile'), dockerfile);
    run(['build', '--platform', 'linux/amd64', '--network', 'none', '--tag', tag, directory]);
    const rawAccepted = run(['image', 'inspect', receipt.image]);
    if (JSON.parse(rawAccepted)[0]?.Id !== receipt.imageID) throw new Error('Local accepted image differs from the publication receipt.');
    const accepted = imageIdentity(rawAccepted);
    const staged = imageIdentity(run(['image', 'inspect', tag]));
    if (JSON.stringify(accepted) !== JSON.stringify(staged)) throw new Error('Staging changed the accepted image configuration or filesystem layers.');
    return { applicationRebuilt: false, localWrapperIdentityVerified: true, platformImportVerified: false };
  } finally {
    try { run(['image', 'rm', tag]); } finally { rmSync(directory, { recursive: true, force: true }); }
  }
}
