import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { containerSurfaces, containerWrapper, surfaceVariable } from './container-artifact.mjs';

const imagePattern = /^atcr\.io\/samclemente\.me\/social-wire-appview@(sha256:[a-f0-9]{64})$/;

export function imageIdentity(raw) {
  const [image] = JSON.parse(raw);
  if (!image?.Config || !Array.isArray(image.RootFS?.Layers) || !image.RootFS.Layers.length ||
    image.Os !== 'linux' || image.Architecture !== 'amd64') throw new Error('Expected a Linux amd64 runtime image.');
  return { config: image.Config, rootfs: image.RootFS, os: image.Os, architecture: image.Architecture };
}

// A surface wrapper may differ from the accepted image only by appending
// APPVIEW_SURFACE. Filesystem layers and every other runtime setting must match.
export function assertSurfaceIdentity(accepted, wrapped, surface) {
  if (!containerSurfaces.includes(surface)) throw new Error('Unknown AppView surface.');
  const acceptedEnv = accepted.config.Env ?? [];
  if (acceptedEnv.some(value => value.startsWith(`${surfaceVariable}=`))) throw new Error('The accepted image must not choose a surface.');
  const { Env: wrappedEnv = [], ...wrappedConfig } = wrapped.config;
  const { Env: _ignored, ...acceptedConfig } = accepted.config;
  if (!isDeepStrictEqual(wrapped.rootfs, accepted.rootfs) || wrapped.os !== accepted.os || wrapped.architecture !== accepted.architecture ||
    !isDeepStrictEqual(wrappedConfig, acceptedConfig) || !isDeepStrictEqual(wrappedEnv, [...acceptedEnv, `${surfaceVariable}=${surface}`])) throw new Error(`The ${surface} wrapper changed the accepted image beyond its surface selection.`);
}

// Isolated context has no source, toolchain or COPY/RUN instruction. Vercel must
// still prove its own import/runtime identity before any alias handover.
export function verifyStagingWrapper(receipt, surface, {
  environment = {}, execute,
} = {}) {
  if (!imagePattern.test(receipt.image ?? '')) throw new Error('Only a digest-pinned, source-free wrapper is permitted.');
  const directory = mkdtempSync(join(tmpdir(), 'social-wire-atcr-wrapper-'));
  const tag = `social-wire-appview-wrapper:${receipt.commit}-${surface}`;
  const run = execute ?? (args => execFileSync('docker', args, {
    env: { ...environment, DOCKER_CONFIG: join(directory, 'docker') },
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 600_000,
  }));
  try {
    writeFileSync(join(directory, 'Dockerfile'), containerWrapper(receipt.image, surface));
    run(['build', '--platform', 'linux/amd64', '--network', 'none', '--tag', tag, directory]);
    const rawAccepted = run(['image', 'inspect', receipt.image]);
    if (JSON.parse(rawAccepted)[0]?.Id !== receipt.imageID) throw new Error('Local accepted image differs from the publication receipt.');
    assertSurfaceIdentity(imageIdentity(rawAccepted), imageIdentity(run(['image', 'inspect', tag])), surface);
    return { surface, applicationRebuilt: false, localWrapperIdentityVerified: true, platformImportVerified: false };
  } finally {
    try { run(['image', 'rm', tag]); } finally { rmSync(directory, { recursive: true, force: true }); }
  }
}
