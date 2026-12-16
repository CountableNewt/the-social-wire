import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { artifactPath, containerArtifactManifest } from './container-artifact.mjs';
import { developmentPilotRun } from './atcr-pilot.mjs';

export const pinRemote = 'https://github.com/CountableNewt/the-social-wire.git';
export const pinMessage = 'chore: pin the accepted AppView container image';
const identity = ['-c', 'user.name=Social Wire Release', '-c', 'user.email=release@thesocialwire.app'];

// Protected Development requires a reviewed PR for every image pin.
export function pinContainerArtifact(staged, { cwd = process.cwd(), environment = process.env,
  execute = (tool, args, options) => execFileSync(tool, args, { cwd, encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'], ...options }),
} = {}) {
  if (!developmentPilotRun(environment) || staged?.commit !== environment.TANGLED_SHA) throw new Error('Only the staged Development revision can be pinned.');
  const manifest = containerArtifactManifest(staged);
  const token = environment.RELEASE_GITHUB_TOKEN;
  if (!token || /\s/.test(token)) throw new Error('A dedicated GitHub release token is required to propose an image pin.');
  const env = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NIX_SSL_CERT_FILE', 'GIT_SSL_CAINFO'].filter(name => environment[name] !== undefined).map(name => [name, environment[name]]));
  const git = (args, extra = {}) => execute('git', args, { cwd, env: { ...env, ...extra } }).trim();
  if (git(['rev-parse', '--verify', 'HEAD^{commit}']) !== staged.commit || git(['status', '--porcelain'])) throw new Error('The pin must start from the clean staged revision.');
  writeFileSync(join(cwd, artifactPath), `${JSON.stringify(manifest, null, 2)}\n`);
  git(['add', '--', artifactPath]);
  git([...identity, 'commit', '--quiet', '--message', pinMessage, '--message', `Source ${staged.commit}, pipeline ${staged.pipeline}, Development deployment ${manifest.development.deploymentId}.`]);
  const pin = git(['rev-parse', '--verify', 'HEAD^{commit}']);
  if (git(['rev-parse', '--verify', 'HEAD^']) !== staged.commit || git(['diff', '--name-only', staged.commit, pin]) !== artifactPath) throw new Error('The pin commit must change only the reviewed manifest.');
  const branch = `chore/pin-appview-${staged.commit}-${staged.pipeline}`;
  // Use a dedicated credential so GitHub runs normal PR checks. Never pass it to builds.
  git(['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential',
    'push', '--quiet', pinRemote, `${pin}:refs/heads/${branch}`], { GH_TOKEN: token });
  const pullRequest = execute('gh', ['pr', 'create', '--repo', 'CountableNewt/the-social-wire',
    '--head', branch, '--base', 'dev', '--title', pinMessage,
    '--body', `Pin the staged AppView image for ${staged.commit} after verification. Deployment: ${manifest.development.deploymentId}.`],
    { cwd, env: { ...env, GH_TOKEN: token } }).trim();
  return { pinCommit: pin, manifest, pullRequest };
}
