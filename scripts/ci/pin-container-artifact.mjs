import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { artifactPath, containerArtifactManifest } from './container-artifact.mjs';
import { developmentPilotRun } from './atcr-pilot.mjs';

export const pinRemote = 'ssh://git@hayabusa.proxy.rlwy.net:25838/did:plc:xghnhpt5boypce72rghkjuzn';
export const pinMessage = 'chore: pin the accepted AppView container image';
const knownHostsPath = 'config/tangled-known-hosts';
const identity = ['-c', 'user.name=Social Wire Release', '-c', 'user.email=release@thesocialwire.app'];

function shellQuote(value) { return `'${value.replaceAll("'", "'\\''")}'`; }

export function reviewedKnownHosts(raw) {
  const lines = raw.split('\n').filter(Boolean);
  if (!lines.length || raw.length > 16384 || lines.some(line => !/^\[hayabusa\.proxy\.rlwy\.net\]:25838 (?:ssh-ed25519|ecdsa-sha2-nistp256|ssh-rsa) [A-Za-z0-9+/]+={0,2}$/.test(line))) throw new Error('Reviewed Tangled SSH host keys are required.');
  return `${lines.join('\n')}\n`;
}

// Commit only the reviewed manifest on top of the exact staged revision. A plain
// push fails if Development moved, so a newer revision supersedes this pin.
export function pinContainerArtifact(staged, { cwd = process.cwd(), environment = process.env,
  execute = (tool, args, options) => execFileSync(tool, args, { cwd, encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'], ...options }),
} = {}) {
  if (!developmentPilotRun(environment) || staged?.commit !== environment.TANGLED_SHA) throw new Error('Only the staged Development revision can be pinned.');
  const manifest = containerArtifactManifest(staged);
  const key = environment.RELEASE_GIT_SSH_KEY;
  if (typeof key !== 'string' || !/^-----BEGIN (?:(?:OPENSSH|RSA|EC) )?PRIVATE KEY-----\n/.test(key) || key.length > 65536) throw new Error('A dedicated release SSH key (RELEASE_GIT_SSH_KEY) is required to pin the image.');
  const hosts = reviewedKnownHosts(readFileSync(join(cwd, knownHostsPath), 'utf8'));
  const env = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NIX_SSL_CERT_FILE', 'GIT_SSL_CAINFO'].filter(name => environment[name] !== undefined).map(name => [name, environment[name]]));
  const git = (args, extra = {}) => execute('git', args, { cwd, env: { ...env, ...extra } }).trim();
  if (git(['rev-parse', '--verify', 'HEAD^{commit}']) !== staged.commit || git(['status', '--porcelain'])) throw new Error('The pin must start from the clean staged revision.');
  writeFileSync(join(cwd, artifactPath), `${JSON.stringify(manifest, null, 2)}\n`);
  git(['add', '--', artifactPath]);
  git([...identity, 'commit', '--quiet', '--message', pinMessage, '--message', `Source ${staged.commit}, pipeline ${staged.pipeline}, Development deployment ${manifest.development.deploymentId}.`]);
  const pin = git(['rev-parse', '--verify', 'HEAD^{commit}']);
  if (git(['rev-parse', '--verify', 'HEAD^']) !== staged.commit || git(['diff', '--name-only', staged.commit, pin]) !== artifactPath) throw new Error('The pin commit must change only the reviewed manifest.');
  const directory = mkdtempSync(join(tmpdir(), 'social-wire-pin-'));
  try {
    const keyPath = join(directory, 'release-key'), hostsPath = join(directory, 'known_hosts');
    writeFileSync(keyPath, `${key.trim()}\n`, { mode: 0o600, flag: 'wx' });
    writeFileSync(hostsPath, hosts, { mode: 0o600, flag: 'wx' });
    git(['push', '--quiet', pinRemote, `${pin}:refs/heads/dev`], {
      GIT_SSH_COMMAND: `ssh -i ${shellQuote(keyPath)} -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=${shellQuote(hostsPath)}` });
  } finally { rmSync(directory, { recursive: true, force: true }); }
  return { pinCommit: pin, manifest };
}
